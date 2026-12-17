import { describe, expect, it } from "vitest";
import { dropWrongExpectedOutput } from "./expected-output";

const spec = (instructions: string, starterCode = "x = 1") => ({ instructions, starterCode });

describe("dropWrongExpectedOutput", () => {
  it("removes a promised output the solution does not print", () => {
    const fixed = dropWrongExpectedOutput(spec("Call it with 2.\n\nExpected Output: 6"), "12\n");
    expect(fixed?.instructions).toBe("Call it with 2.");
  });

  it("keeps a right one, inline or under the label", () => {
    expect(dropWrongExpectedOutput(spec("Print it.\n**Expected output:** `12`"), "12\n")).toBeNull();
    expect(dropWrongExpectedOutput(spec("Do it.", "# The final output should be:\n# Red\n# Green"), "Red\nGreen\n")).toBeNull();
  });

  it("removes a wrong one from the starter code and keeps the code after it", () => {
    const fixed = dropWrongExpectedOutput(spec("Сделайте.", "# Ожидаемый вывод:\n# 6\n\nx = 1"), "12\n");
    expect(fixed).toEqual({ instructions: "Сделайте.", starterCode: "\nx = 1" });
  });

  it("removes a wrong promise written as a sentence, in the three languages", () => {
    const fixed = dropWrongExpectedOutput(
      spec("Print `x.grad`. The expected output is `tensor([27.0])`. Use `backward()`."),
      "tensor([27.])\n"
    );
    expect(fixed?.instructions).toBe("Print `x.grad`. Use `backward()`.");
    expect(dropWrongExpectedOutput(spec("Выведите сумму. Ожидаемый вывод — `6`."), "12\n")?.instructions).toBe("Выведите сумму.");
    expect(dropWrongExpectedOutput(spec("Imprime la suma. La salida esperada es `6`"), "12\n")?.instructions).toBe("Imprime la suma.");
  });

  it("keeps a right sentence and one that promises no exact value", () => {
    expect(dropWrongExpectedOutput(spec("Print it. The expected output is `12`."), "12\n")).toBeNull();
    expect(dropWrongExpectedOutput(spec("The expected output is a list of `int` values."), "[1]\n")).toBeNull();
  });

  it("leaves a task without a promise alone", () => {
    expect(dropWrongExpectedOutput(spec("Print the sum."), "3\n")).toBeNull();
  });
});
