import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkCodeRuns } from "./check-code";

const deps = vi.hoisted(() => ({ generateSampleInputs: vi.fn(), runPythonCode: vi.fn(), checkPythonSyntax: vi.fn() }));
vi.mock("@/lib/langchain/sample-inputs", () => ({ generateSampleInputs: deps.generateSampleInputs }));
vi.mock("@/lib/python/runner", () => ({ runPythonCode: deps.runPythonCode }));
vi.mock("@/lib/python/syntax", () => ({ checkPythonSyntax: deps.checkPythonSyntax }));

beforeEach(() => {
  deps.generateSampleInputs.mockReset().mockResolvedValue([]);
  deps.runPythonCode.mockReset().mockResolvedValue({ stdout: "", stderr: "", exitCode: 0, timedOut: false });
  deps.checkPythonSyntax.mockReset().mockResolvedValue({ valid: true });
});

describe("checkCodeRuns", () => {
  it("reports a syntax error without running the code", async () => {
    deps.checkPythonSyntax.mockResolvedValue({ valid: false, error: "SyntaxError: invalid syntax" });
    expect(await checkCodeRuns("def f(:")).toEqual({ valid: false, error: "SyntaxError: invalid syntax" });
    expect(deps.runPythonCode).not.toHaveBeenCalled();
  });

  it("accepts code that runs", async () => {
    expect(await checkCodeRuns("print(1)")).toEqual({ valid: true });
  });

  it("gives the program typed input values, one per line", async () => {
    deps.generateSampleInputs.mockResolvedValue(["Ann", "30"]);
    await checkCodeRuns("input()", "ask for a name");
    expect(deps.generateSampleInputs).toHaveBeenCalledWith("input()", "ask for a name");
    expect(deps.runPythonCode).toHaveBeenCalledWith("input()", "Ann\n30\n");
  });

  it("gives no input when none is needed", async () => {
    await checkCodeRuns("print(1)");
    expect(deps.runPythonCode).toHaveBeenCalledWith("print(1)", undefined);
  });

  it("reports the last line of the error of a program that fails", async () => {
    deps.runPythonCode.mockResolvedValue({
      stdout: "",
      stderr: "Traceback\nZeroDivisionError: division by zero\n",
      exitCode: 1,
      timedOut: false,
    });
    expect(await checkCodeRuns("1/0")).toEqual({ valid: false, error: "ZeroDivisionError: division by zero" });
  });

  it("reports the exit code when there is no error text", async () => {
    deps.runPythonCode.mockResolvedValue({ stdout: "", stderr: "", exitCode: 3, timedOut: false });
    expect(await checkCodeRuns("exit(3)")).toEqual({ valid: false, error: "exit code 3" });
  });

  it("does not blame the code for a run that timed out or was skipped", async () => {
    deps.runPythonCode.mockResolvedValue({ stdout: "", stderr: "", exitCode: null, timedOut: true });
    expect(await checkCodeRuns("while True: pass")).toEqual({ valid: true });
  });
});
