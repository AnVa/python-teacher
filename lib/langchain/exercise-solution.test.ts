import { beforeEach, describe, expect, it, vi } from "vitest";
import { rememberSolution, suggestSolution, writeSolution } from "./exercise-solution";

const deps = vi.hoisted(() => ({ invoke: vi.fn(), tryCode: vi.fn(), judgeSolution: vi.fn() }));
vi.mock("@/lib/ollama/config", () => ({ createHelperModel: () => ({ invoke: deps.invoke }) }));
vi.mock("@/lib/python/check-code", () => ({ tryCode: deps.tryCode }));
vi.mock("@/lib/logging/activity-log", () => ({ logEvent: vi.fn() }));
vi.mock("./review-verdict", () => ({ judgeSolution: deps.judgeSolution }));

const run = { stdout: "50\n", stderr: "", exitCode: 0, timedOut: false };
const passed = { passed: true, score: 100, unmet: [] };
const refused = (score: number) => ({ passed: false, score, unmet: ["named `calculate_area`"] });
const prompt = (call: number) => String(deps.invoke.mock.calls[call][0][0].content);
// Each test has its own task: remembered solutions live as long as the process.
let number = 0;
const task = () => ({ instructions: `Task ${++number}`, starterCode: "" });

beforeEach(() => {
  deps.invoke.mockReset().mockResolvedValue({ content: "print(50)" });
  deps.tryCode.mockReset().mockResolvedValue({ run });
  deps.judgeSolution.mockReset().mockResolvedValue(passed);
});

describe("writeSolution", () => {
  it("takes the code out of a fence, also with text around it", async () => {
    deps.invoke.mockResolvedValue({ content: "Here:\n```python\nprint(1)\n```\nDone." });
    expect(await writeSolution(task(), "")).toBe("print(1)");
    deps.invoke.mockResolvedValue({ content: "print(2)\n```" });
    expect(await writeSolution(task(), "")).toBe("print(2)");
  });
});

describe("suggestSolution", () => {
  it("uses the solution written when the exercise was checked, after judging it", async () => {
    const spec = task();
    rememberSolution(spec, "print(5 * 10)");
    expect(await suggestSolution(spec)).toEqual({ code: "print(5 * 10)", confirmed: true });
    expect(deps.invoke).not.toHaveBeenCalled();
    expect(deps.judgeSolution).toHaveBeenCalledWith(expect.objectContaining({ code: "print(5 * 10)", run }));
  });

  it("sends back an error or an unmet requirement until the solution is right", async () => {
    deps.tryCode.mockResolvedValueOnce({ error: "NameError: x", run: { ...run, exitCode: 1 } });
    deps.judgeSolution.mockResolvedValueOnce(refused(40));
    expect(await suggestSolution(task())).toEqual({ code: "print(50)", confirmed: true });
    expect(prompt(1)).toContain("NameError: x");
    expect(prompt(2)).toContain("named `calculate_area`");
  });

  it("gives the best solution that runs, marked as not confirmed, when the judge is never satisfied", async () => {
    for (const code of ["a = 1", "b = 2", "c = 3"]) deps.invoke.mockResolvedValueOnce({ content: code });
    for (const score of [30, 70, 50]) deps.judgeSolution.mockResolvedValueOnce(refused(score));
    expect(await suggestSolution(task())).toEqual({ code: "b = 2", confirmed: false });
  });

  it("gives nothing when no try runs", async () => {
    deps.tryCode.mockResolvedValue({ error: "SyntaxError" });
    expect(await suggestSolution(task())).toBeNull();
    expect(deps.invoke).toHaveBeenCalledTimes(3);
  });

  it("accepts a solution that runs when it cannot be judged", async () => {
    deps.judgeSolution.mockResolvedValue(null);
    expect(await suggestSolution(task())).toEqual({ code: "print(50)", confirmed: true });
  });
});
