import { describe, expect, it, vi } from "vitest";
import { runFunctionTests } from "./function-tests";
import { isolationKind } from "./isolation";

vi.mock("@/lib/logging/activity-log", () => ({ logEvent: vi.fn() }));

const withSandbox = isolationKind() !== "none" ? describe : describe.skip;
const outcome = async (code: string, check: string, setup = "") => (await runFunctionTests(code, [{ setup, check }]))?.[0];

const ACCOUNT = `class Account:
    def __init__(self):
        self.balance = 0
    def withdraw(self, amount):
        if amount > self.balance:
            raise ValueError("no")
        self.balance -= amount`;

withSandbox("runFunctionTests", () => {
  it("passes a check that holds and reports the value of one that does not", async () => {
    const code = "def average(nums):\n    return sum(nums) // len(nums)";
    const results = await runFunctionTests(code, [
      { setup: "", check: "average([2, 4]) == 3" },
      { setup: "nums = [1, 2]", check: "average(nums) == 1.5" },
    ]);
    expect(results).toEqual([{ status: "passed" }, { status: "failed", got: "1" }]);
  });

  it("compares floats with a tolerance, also inside lists", async () => {
    const code = "def add(a, b):\n    return a + b";
    expect(await outcome(code, "add(0.1, 0.2) == 0.3")).toEqual({ status: "passed" });
    expect(await outcome(code, "[add(0.1, 0.2)] == [0.3]")).toEqual({ status: "passed" });
  });

  it("checks errors the task asks for, also of a statement", async () => {
    const setup = "a = Account()";
    expect(await outcome(ACCOUNT, "a.withdraw(5) raises ValueError", setup)).toEqual({ status: "passed" });
    expect(await outcome(ACCOUNT, "a.withdraw(0) raises ValueError", setup)).toEqual({ status: "failed", got: "no error" });
    expect(await outcome(ACCOUNT, "a.balance = 1 raises ValueError", setup)).toEqual({ status: "failed", got: "no error" });
    expect(await outcome(ACCOUNT, "a.withdraw('x') raises ValueError", setup)).toEqual({ status: "failed", got: "TypeError" });
  });

  it("reports an unexpected error by its name", async () => {
    expect(await outcome("def first(items):\n    return items[0]", "first([]) == None")).toEqual({ status: "failed", got: "IndexError" });
  });

  it("does not hold a broken test against the program", async () => {
    const code = "def f():\n    return 1";
    expect(await outcome(code, "unknown() == 1")).toEqual({ status: "inapplicable" });
    expect(await outcome(code, "f() == }, {")).toEqual({ status: "inapplicable" });
  });

  it("works when the program reuses the names of builtins and prints", async () => {
    expect(await outcome("print('hi', end='')\nlist = print = json = 5\ndef f():\n    return 1", "f() == 1")).toEqual({ status: "passed" });
  });

  it("is null when the program itself fails", async () => {
    expect(await runFunctionTests("1 / 0", [{ setup: "", check: "True" }])).toBeNull();
  });
});
