import { beforeEach, describe, expect, it, vi } from "vitest";
import { MISSING_CONSTRUCT_CAP } from "@/lib/lesson/mastery";
import { judgeSolution } from "./review-verdict";

const model = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/ollama/config", () => ({ createHelperModel: () => model }));
const tests = vi.hoisted(() => ({ failedBehaviour: vi.fn() }));
vi.mock("./solution-tests", () => tests);

const ran = { exitCode: 0, stdout: "5\n", stderr: "" };
const base = { task: "Print 5.", code: "print(5)", run: ran, missingKeywords: [] as string[] };
const answer = (requirements: unknown) => model.invoke.mockResolvedValue({ content: JSON.stringify({ requirements }) });

beforeEach(() => {
  model.invoke.mockReset();
  tests.failedBehaviour.mockReset().mockResolvedValue([]);
});

describe("judgeSolution", () => {
  it("fails a program that does not run, without asking the model", async () => {
    const verdict = await judgeSolution({ ...base, run: { exitCode: 1, stdout: "", stderr: "boom" } });
    expect(verdict).toEqual({ passed: false, score: 1, unmet: ["the program does not run without errors"] });
    expect(model.invoke).not.toHaveBeenCalled();
  });

  it("fails a program without a required construct, with a capped score, without asking the model", async () => {
    const verdict = await judgeSolution({ ...base, missingKeywords: ["or", "while"] });
    expect(verdict).toEqual({ passed: false, score: MISSING_CONSTRUCT_CAP, unmet: ["uses or", "uses while"] });
    expect(model.invoke).not.toHaveBeenCalled();
  });

  it("accepts a solution that meets every requirement", async () => {
    answer([
      { requirement: "prints 5", met: true },
      { requirement: "uses print", met: true },
    ]);
    expect(await judgeSolution(base)).toEqual({ passed: true, score: 10, unmet: [] });
  });

  it("does not accept a solution with an unmet requirement, however many are met", async () => {
    answer([
      { requirement: "a", met: true },
      { requirement: "b", met: true },
      { requirement: "c", met: true },
      { requirement: "returns the result unchanged", met: false },
    ]);
    const verdict = await judgeSolution(base);
    expect(verdict).toEqual({ passed: false, score: 8, unmet: ["returns the result unchanged"] });
  });

  it("does not accept a solution that fails a test, although the judge accepts it", async () => {
    answer([
      { requirement: "a", met: true },
      { requirement: "b", met: true },
      { requirement: "c", met: true },
    ]);
    tests.failedBehaviour.mockResolvedValue(["`f(0) == 1` does not hold"]);
    expect(await judgeSolution(base)).toEqual({ passed: false, score: 8, unmet: ["`f(0) == 1` does not hold"] });
  });

  it("does not run tests for a solution the judge already rejects", async () => {
    answer([{ requirement: "a", met: false }]);
    await judgeSolution(base);
    expect(tests.failedBehaviour).not.toHaveBeenCalled();
  });

  it("keeps the judge's acceptance when the tests cannot be prepared", async () => {
    answer([{ requirement: "a", met: true }]);
    tests.failedBehaviour.mockRejectedValue(new Error("ollama down"));
    expect((await judgeSolution(base))?.passed).toBe(true);
  });

  it("cuts a long requirement text", async () => {
    answer([{ requirement: "x".repeat(200), met: false }]);
    expect((await judgeSolution(base))?.unmet[0]).toHaveLength(80);
  });

  it("is null when the verdict cannot be read, so the solution is not counted", async () => {
    answer([]);
    expect(await judgeSolution(base)).toBeNull();
    answer([{ requirement: "a", met: "yes" }]);
    expect(await judgeSolution(base)).toBeNull();
    model.invoke.mockResolvedValue({ content: "not json" });
    expect(await judgeSolution(base)).toBeNull();
    model.invoke.mockResolvedValue({ content: JSON.stringify({ other: 1 }) });
    expect(await judgeSolution(base)).toBeNull();
  });

  it("is null when the model fails", async () => {
    model.invoke.mockImplementation(async () => {
      throw new Error("ollama down");
    });
    expect(await judgeSolution(base)).toBeNull();
  });
});
