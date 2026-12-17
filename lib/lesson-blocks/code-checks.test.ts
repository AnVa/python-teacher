import { describe, expect, it } from "vitest";
import {
  closestNearMissOption,
  hasNonEnglishCode,
  stripPythonStringsAndComments,
  translatePythonKeywordsBackToEnglish,
  verifyQuizCodeAnswers,
} from "./code-checks";
import type { LessonBlock, QuizCodeRunner, QuizQuestionSpec } from "./types";

describe("stripPythonStringsAndComments", () => {
  it("removes strings and comments but keeps code", () => {
    const stripped = stripPythonStringsAndComments('x = "hi" # note\ny = 1');
    expect(stripped).toContain("x =");
    expect(stripped).toContain("y = 1");
    expect(stripped).not.toContain("hi");
    expect(stripped).not.toContain("note");
  });

  it("handles escaped quotes inside strings", () => {
    expect(stripPythonStringsAndComments("s = 'it\\'s'; t = 2")).toBe("s = ; t = 2");
  });
});

describe("hasNonEnglishCode", () => {
  it("is false when non-English text is only in strings and comments", () => {
    expect(hasNonEnglishCode('print("Привет")  # комментарий')).toBe(false);
  });

  it("is true when a Cyrillic word is in the code itself", () => {
    expect(hasNonEnglishCode("если x и y: pass")).toBe(true);
  });
});

describe("translatePythonKeywordsBackToEnglish", () => {
  it("turns Russian operator words back into Python", () => {
    expect(translatePythonKeywordsBackToEnglish("x = a и b")).toBe("x = a and b");
    expect(translatePythonKeywordsBackToEnglish("x = a или не b")).toBe("x = a or not b");
  });

  it("leaves strings and identifiers alone", () => {
    const code = 'print("а и б")\nимя = 1';
    expect(translatePythonKeywordsBackToEnglish(code)).toBe(code);
  });
});

describe("closestNearMissOption", () => {
  it("finds the option that differs by one character", () => {
    expect(closestNearMissOption(["[1, 2, 3]", "[1, 2]", "None"], "[1, 2, 3 ]")).toBe(0);
  });

  it("returns null when an option matches exactly or nothing is close", () => {
    expect(closestNearMissOption(["abc", "xyz"], "abc")).toBeNull();
    expect(closestNearMissOption(["abc", "xyz"], "completely different")).toBeNull();
  });

  it("returns null when two options are equally close", () => {
    expect(closestNearMissOption(["abd", "abe"], "abc")).toBeNull();
  });

  it("matches multi-line output written with backslashes", () => {
    expect(closestNearMissOption(["a\\b", "c"], "a\nb")).toBe(0);
  });

  it("matches a transliterated option", () => {
    expect(closestNearMissOption(["privet", "poka"], "привет")).toBe(0);
  });
});

describe("verifyQuizCodeAnswers", () => {
  const spec = (over: Partial<QuizQuestionSpec> = {}): QuizQuestionSpec => ({
    question: "What prints?",
    code: "print('x')",
    options: ["a", "b", "c"],
    correctIndex: 0,
    ...over,
  });
  const quiz = (...questions: QuizQuestionSpec[]): LessonBlock[] => [{ kind: "quiz", questions }];
  const runner =
    (stdout: string, exitCode: number | null = 0, timedOut = false): QuizCodeRunner =>
    async () => ({ stdout, exitCode, timedOut });

  it("corrects a declared answer that the real output contradicts", async () => {
    const result = await verifyQuizCodeAnswers(quiz(spec()), runner("b\n"));
    expect(result.corrections).toEqual([{ question: "What prints?", from: 0, to: 1 }]);
    const block = result.blocks[0];
    expect(block.kind === "quiz" && block.questions[0].correctIndex).toBe(1);
  });

  it("leaves a correct question alone", async () => {
    const result = await verifyQuizCodeAnswers(quiz(spec()), runner("a"));
    expect(result.corrections).toEqual([]);
  });

  it("does nothing when the code fails, times out or the output matches no option", async () => {
    for (const run of [runner("", 1), runner("a", 0, true), runner("zzz")]) {
      const result = await verifyQuizCodeAnswers(quiz(spec()), run);
      expect(result.corrections).toEqual([]);
    }
  });

  describe("when no option is what the code prints", () => {
    const first = (blocks: LessonBlock[]) => (blocks[0].kind === "quiz" ? blocks[0].questions[0] : undefined);
    const wrong = { options: ["[2, 8, 18]", "[2, 6, 11]"], explanation: "2, 8 and 18." };

    it("gives the marked option the real output and drops the explanation of a wrong result", async () => {
      const result = await verifyQuizCodeAnswers(quiz(spec(wrong)), runner("[8, 12]\n"));
      expect(first(result.blocks)).toMatchObject({ options: ["[8, 12]", "[2, 6, 11]"], correctIndex: 0, explanation: undefined });
      expect(result.repaired).toHaveLength(1);
    });

    it("keeps the explanation when the marked option was one of the printed lines", async () => {
      const result = await verifyQuizCodeAnswers(quiz(spec({ options: ["None", "20"], explanation: "No return." })), runner("20\nNone\n"));
      expect(first(result.blocks)).toMatchObject({ options: ["20\nNone", "20"], explanation: "No return." });
    });

    it.each([
      ["the question is about one line", { ...wrong, question: "What does the last print show?" }],
      ["the output differs from run to run", { ...wrong, code: "print(random.random())" }],
      ["the question is not about the output", { ...wrong, question: "Which type is it?" }],
      ["an option says it in words", { options: ["It prints [8, 12]", "x"] }],
    ])("leaves the question alone when %s", async (_case, over) => {
      const question = spec(over);
      const result = await verifyQuizCodeAnswers(quiz(question), runner("[8, 12]\n"));
      expect(first(result.blocks)).toEqual(question);
    });
  });

  it("does nothing when two options match the output", async () => {
    const result = await verifyQuizCodeAnswers(quiz(spec({ options: ["b", "b", "c"], correctIndex: 2 })), runner("b"));
    expect(result.corrections).toEqual([]);
  });

  it("skips multiple-choice questions and questions without code", async () => {
    let calls = 0;
    const counting: QuizCodeRunner = async () => {
      calls++;
      return { stdout: "b", exitCode: 0, timedOut: false };
    };
    await verifyQuizCodeAnswers(
      quiz(spec({ type: "multiple", correctIndexes: [0, 1], correctIndex: undefined }), spec({ code: undefined })),
      counting
    );
    expect(calls).toBe(0);
  });

  it("repairs code whose Russian keywords made it fail, then checks the answer", async () => {
    const run: QuizCodeRunner = async (code) =>
      code.includes(" и ") ? { stdout: "", exitCode: 1, timedOut: false } : { stdout: "b", exitCode: 0, timedOut: false };
    const result = await verifyQuizCodeAnswers(quiz(spec({ code: "print(1 и 2)" })), run);
    expect(result.repaired).toHaveLength(1);
    const block = result.blocks[0];
    expect(block.kind === "quiz" && block.questions[0]).toMatchObject({ code: "print(1 and 2)", correctIndex: 1 });
  });

  it("keeps the question when the runner throws", async () => {
    const result = await verifyQuizCodeAnswers(quiz(spec()), async () => {
      throw new Error("sandbox down");
    });
    expect(result.corrections).toEqual([]);
  });

  it("fixes the text of a near-miss option to the real output", async () => {
    const result = await verifyQuizCodeAnswers(quiz(spec({ options: ["[1, 2, 3]", "None", "x"], correctIndex: 1 })), runner("[1, 2, 3 ]"));
    const block = result.blocks[0];
    expect(block.kind === "quiz" && block.questions[0]).toMatchObject({ correctIndex: 0, options: ["[1, 2, 3 ]", "None", "x"] });
  });
});
