import { describe, expect, it } from "vitest";
import type { QuizQuestionSpec } from "@/lib/lesson-blocks";
import { callsUndefinedFunction, codeRevealsAnswer, OUTPUT_QUESTION_RE } from "./quiz-leak";

const q = (over: Partial<QuizQuestionSpec>): QuizQuestionSpec => ({
  question: "Which one?",
  options: ["a", "b", "c"],
  correctIndex: 0,
  ...over,
});

describe("OUTPUT_QUESTION_RE", () => {
  it.each([
    "What does this print?",
    "What is the output?",
    "Что выведет код?",
    "Что будет выведено в консоль?",
    "What will be printed?",
    "¿Qué imprime?",
  ])("matches %s", (text) => {
    expect(OUTPUT_QUESTION_RE.test(text)).toBe(true);
  });

  it("does not match a question about something else", () => {
    expect(OUTPUT_QUESTION_RE.test("Which function finds the smallest item?")).toBe(false);
  });
});

describe("codeRevealsAnswer", () => {
  it("is false without code, and for questions about the output of the code", () => {
    expect(codeRevealsAnswer(q({}))).toBe(false);
    expect(
      codeRevealsAnswer(
        q({ question: "What does this print?", code: "print('long answer text')", options: ["print('long answer text')", "b"] })
      )
    ).toBe(false);
  });

  it("is true when the marked option is written in the code", () => {
    expect(codeRevealsAnswer(q({ code: "x = [3, 1]\ny = sorted(x)", options: ["sorted(x)", "other()", "none"], correctIndex: 0 }))).toBe(
      true
    );
  });

  it("is true when the marked option names a function the code calls", () => {
    expect(codeRevealsAnswer(q({ code: "result = min(values)", options: ["min", "max", "sum"], correctIndex: 0 }))).toBe(true);
  });

  it("is false when the code does not contain the answer", () => {
    expect(codeRevealsAnswer(q({ code: "values = [1, 2]", options: ["min", "max", "sum"], correctIndex: 0 }))).toBe(false);
  });

  it("looks at every marked option of a multiple-choice question", () => {
    const spec = q({ type: "multiple", correctIndexes: [1, 2], correctIndex: undefined, code: "z = abs(x)", options: ["a", "b", "abs"] });
    expect(codeRevealsAnswer(spec)).toBe(true);
  });
});

describe("callsUndefinedFunction", () => {
  it("is true when a call in the question or options is not defined in the code or built in", () => {
    expect(callsUndefinedFunction(q({ question: "What does process_user('Bob') return?" }))).toBe(true);
  });

  it("is false when the code defines the function", () => {
    expect(callsUndefinedFunction(q({ question: "What does greet('Bob') return?", code: "def greet(name):\n    return name" }))).toBe(
      false
    );
  });

  it("is false for built-ins and keywords, and for method calls", () => {
    expect(callsUndefinedFunction(q({ question: "Does len(x) work?", options: ["print(x)", "x.append(1)", "if (x):"] }))).toBe(false);
  });

  it("does not take a bracket in prose, or a method named on its own, for a call", () => {
    const options = ["The loop runs forever (infinite loop).", "It sets the initial state (attributes)"];
    expect(callsUndefinedFunction(q({ options }))).toBe(false);
    expect(callsUndefinedFunction(q({ question: "What does `get()` return for a missing key?" }))).toBe(false);
    expect(callsUndefinedFunction(q({ question: "What does `greet()` return?" }))).toBe(true);
  });

  it("accepts a lambda assigned to a name", () => {
    expect(callsUndefinedFunction(q({ question: "What does double(3) give?", code: "double = lambda n: n * 2" }))).toBe(false);
  });
});
