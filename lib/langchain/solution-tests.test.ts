import { beforeEach, describe, expect, it, vi } from "vitest";
import { failedBehaviour, namedInTask, testsStudentCode } from "./solution-tests";

const model = vi.hoisted(() => ({ tests: vi.fn(), reference: vi.fn() }));
vi.mock("@/lib/ollama/config", () => ({
  createHelperModel: (purpose: string) => ({ invoke: purpose === "solution tests" ? model.tests : model.reference }),
}));
vi.mock("@/lib/logging/activity-log", () => ({ logEvent: vi.fn() }));
const run = vi.hoisted(() => vi.fn());
vi.mock("@/lib/python/function-tests", () => ({ runFunctionTests: run }));

const REFERENCE = "def average(nums):\n    return sum(nums) / len(nums)";
const passed = { status: "passed" };
const writes = (tests: unknown) => model.tests.mockResolvedValue({ content: JSON.stringify({ tests }) });

// The tests of a task are cached for the whole process: every case uses its own task.
let taskNumber = 0;
const newTask = () => `Write \`average(nums)\`, variant ${++taskNumber}.`;

beforeEach(() => {
  vi.resetAllMocks();
  model.reference.mockResolvedValue({ content: `\`\`\`python\n${REFERENCE}\n\`\`\`` });
});

describe("namedInTask", () => {
  it("finds the functions and classes the task names, and no helpers", () => {
    const code = "class Account:\n    def pay(self): ...\nasync def fetch(): ...\ndef helper(): ...";
    expect(namedInTask("Write a class `Account` and `async def fetch()`", code)).toEqual(["Account", "fetch"]);
  });
});

describe("testsStudentCode", () => {
  it("needs the named function", () => {
    expect(testsStudentCode({ setup: "", check: "average([1]) == 1" }, ["average"])).toBe(true);
    expect(testsStudentCode({ setup: "", check: "sum([1]) == 1" }, ["average"])).toBe(false);
  });

  it.each(["def average(nums): return 1", "class average: pass", "average = lambda nums: 1"])(
    "refuses a test that brings its own: %s",
    (setup) => {
      expect(testsStudentCode({ setup, check: "average([1]) == 1" }, ["average"])).toBe(false);
    }
  );
});

describe("failedBehaviour", () => {
  it("reports the tests the solution fails, with the value it gives", async () => {
    writes([{ setup: "nums = [1, 2]", check: "average(nums) == 1.5" }]);
    run.mockResolvedValueOnce([passed]).mockResolvedValueOnce([{ status: "failed", got: "1" }]);
    expect(await failedBehaviour(newTask(), "def average(nums): ...")).toEqual([
      "`average(nums) == 1.5` after `nums = [1, 2]` does not hold: the code gives 1",
    ]);
  });

  it("drops a test that the reference solution does not pass", async () => {
    const wrong = { setup: "", check: "average([1]) == 7" };
    const right = { setup: "", check: "average([4]) == 4" };
    writes([wrong, right]);
    run.mockResolvedValueOnce([{ status: "failed", got: "1.0" }, passed]).mockResolvedValueOnce([passed]);
    expect(await failedBehaviour(newTask(), REFERENCE)).toEqual([]);
    expect(run).toHaveBeenLastCalledWith(REFERENCE, [right]);
  });

  it("prepares the tests of a task once", async () => {
    writes([{ setup: "", check: "average([4]) == 4" }]);
    run.mockResolvedValue([passed]);
    const task = newTask();
    await failedBehaviour(task, REFERENCE);
    await failedBehaviour(task, REFERENCE);
    expect(model.tests).toHaveBeenCalledTimes(1);
  });

  it("tries again after the tests could not be written", async () => {
    model.tests.mockRejectedValueOnce(new Error("ollama down"));
    const task = newTask();
    await expect(failedBehaviour(task, REFERENCE)).rejects.toThrow("ollama down");
    writes([]);
    expect(await failedBehaviour(task, REFERENCE)).toEqual([]);
  });

  it("tests nothing for a program that reads input or defines nothing the task names", async () => {
    expect(await failedBehaviour(newTask(), `${REFERENCE}\nprint(average([int(input())]))`)).toEqual([]);
    expect(await failedBehaviour("Print 5.", "print(5)")).toEqual([]);
    expect(model.tests).not.toHaveBeenCalled();
  });

  it("says nothing when the program with the tests did not run to its end", async () => {
    writes([{ setup: "", check: "average([4]) == 4" }]);
    run.mockResolvedValueOnce([passed]).mockResolvedValueOnce(null);
    expect(await failedBehaviour(newTask(), REFERENCE)).toEqual([]);
  });
});
