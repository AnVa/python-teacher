import { describe, expect, it } from "vitest";
import {
  dropBlankQuizOptions,
  isQuizQuestionSpec,
  looksLikeLetteredQuiz,
  normalizeQuizPayload,
  parseMultipleQuizQuestions,
  questionWithoutCode,
  splitQuestionCode,
  stripCodeLabel,
} from "./quiz-spec";

const q = (extra: Record<string, unknown> = {}) => ({ question: "What?", options: ["a", "b", "c"], correctIndex: 1, ...extra });

describe("isQuizQuestionSpec", () => {
  it("accepts a normal single-answer question", () => {
    expect(isQuizQuestionSpec(q())).toBe(true);
  });

  it("rejects a missing or empty question", () => {
    expect(isQuizQuestionSpec(q({ question: "  " }))).toBe(false);
    expect(isQuizQuestionSpec({ options: ["a", "b"], correctIndex: 0 })).toBe(false);
  });

  it("needs at least two options", () => {
    expect(isQuizQuestionSpec(q({ options: ["a"] }))).toBe(false);
    expect(isQuizQuestionSpec(q({ options: [] }))).toBe(false);
  });

  it("needs a declared correct answer", () => {
    expect(isQuizQuestionSpec({ question: "?", options: ["a", "b"] })).toBe(false);
    expect(isQuizQuestionSpec({ type: "multiple", question: "?", options: ["a", "b"], correctIndexes: [] })).toBe(false);
  });

  it("reads correctIndexes without a type as a multiple-choice question", () => {
    const spec = { question: "?", options: ["a", "b", "c"], correctIndexes: [0, 2] };
    expect(isQuizQuestionSpec(spec)).toBe(true);
    expect((spec as { type?: string }).type).toBe("multiple");
  });

  it("trims keys such as `question ` on the way", () => {
    expect(isQuizQuestionSpec({ "question ": "What?", options: ["a", "b"], correctIndex: 0 })).toBe(true);
  });

  it("rejects things that are not objects", () => {
    expect(isQuizQuestionSpec(null)).toBe(false);
    expect(isQuizQuestionSpec("text")).toBe(false);
  });
});

describe("dropBlankQuizOptions", () => {
  it("removes blank options and shifts the correct index", () => {
    const spec = q({ options: ["a", "", "c"], correctIndex: 2 });
    expect(dropBlankQuizOptions(spec)).toBe(true);
    expect(spec.options).toEqual(["a", "c"]);
    expect(spec.correctIndex).toBe(1);
  });

  it("shows a blank option that is the correct answer as an empty string literal", () => {
    const spec = q({ options: ["0", "", "None"], correctIndex: 1 });
    expect(dropBlankQuizOptions(spec)).toBe(true);
    expect(spec.options).toEqual(["0", '""', "None"]);
  });

  it("shifts every index of a multiple-choice question", () => {
    const spec = { options: ["a", " ", "c", "d"], correctIndexes: [0, 3] };
    expect(dropBlankQuizOptions(spec)).toBe(true);
    expect(spec.options).toEqual(["a", "c", "d"]);
    expect(spec.correctIndexes).toEqual([0, 2]);
  });
});

describe("parseMultipleQuizQuestions", () => {
  it("collects every question written back to back in one fence", () => {
    const body = `${JSON.stringify(q({ question: "One?" }))}\n\n${JSON.stringify(q({ question: "Two?" }))}`;
    expect(parseMultipleQuizQuestions(body)?.map((x) => x.question)).toEqual(["One?", "Two?"]);
  });

  it("returns null for a single object, to leave it to the normal path", () => {
    expect(parseMultipleQuizQuestions(JSON.stringify(q()))).toBeNull();
  });

  it("is all or nothing: one bad question makes it null", () => {
    const body = `${JSON.stringify(q())}\n${JSON.stringify({ question: "bad", options: ["only"] })}`;
    expect(parseMultipleQuizQuestions(body)).toBeNull();
  });
});

describe("normalizeQuizPayload", () => {
  it("accepts a wrapper with different field names", () => {
    const payload = { quiz: [{ question: "Q?", options: ["a", "b"], correctOptionIndex: 1, explanation: "e" }] };
    expect(normalizeQuizPayload(payload)).toEqual([
      { question: "Q?", options: ["a", "b"], correctIndex: 1, explanation: "e", code: undefined },
    ]);
  });

  it("accepts a bare array and a single bare object", () => {
    expect(normalizeQuizPayload([q()])).toHaveLength(1);
    expect(normalizeQuizPayload(q())).toHaveLength(1);
  });

  it("recognises several correct answers", () => {
    const result = normalizeQuizPayload({ questions: [{ question: "Q?", options: ["a", "b", "c"], correctOptionIndexes: [0, 1] }] });
    expect(result?.[0]).toMatchObject({ type: "multiple", correctIndexes: [0, 1] });
  });

  it("is all or nothing", () => {
    expect(normalizeQuizPayload([q(), { question: "bad" }])).toBeNull();
    expect(normalizeQuizPayload([])).toBeNull();
    expect(normalizeQuizPayload("text")).toBeNull();
  });
});

describe("looksLikeLetteredQuiz", () => {
  it("detects a quiz written as lettered prose", () => {
    expect(looksLikeLetteredQuiz("What type is x?\nA) int\nB) str\nC) list")).toBe(true);
    expect(looksLikeLetteredQuiz("Что выведет код?\nА. один\nБ. два")).toBe(true);
  });

  it("needs a question mark and two options", () => {
    expect(looksLikeLetteredQuiz("Steps\nA) first\nB) second")).toBe(false);
    expect(looksLikeLetteredQuiz("What?\nA) only one")).toBe(false);
  });
});

describe("question and code splitting", () => {
  it("removes code that the question repeats in its text", () => {
    expect(questionWithoutCode("What does x = 5 print(x) show?", "x = 5\nprint(x)")).toBe("What does show?");
  });

  it("keeps the question when the code is not repeated in it", () => {
    expect(questionWithoutCode("What does x do?", "x = 5\nprint(x)")).toBe("What does x do?");
  });

  it("moves code written on the lines after the question into its own field", () => {
    expect(splitQuestionCode("What happens?\nquantity = int('10')\nprint(quantity)")).toEqual({
      question: "What happens?",
      code: "quantity = int('10')\nprint(quantity)",
    });
  });

  it("leaves a question without code alone", () => {
    expect(splitQuestionCode("What is a list?")).toEqual({ question: "What is a list?" });
  });

  it("strips a label from the code", () => {
    expect(stripCodeLabel("code: a = 5")).toBe("a = 5");
    expect(stripCodeLabel("Код: a = 5")).toBe("a = 5");
    expect(stripCodeLabel("codec = 5")).toBe("codec = 5");
  });
});
