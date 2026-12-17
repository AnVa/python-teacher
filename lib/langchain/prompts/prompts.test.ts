import { describe, expect, it } from "vitest";
import {
  buildExerciseReviewMessage,
  buildSolutionVerdictPrompt,
  buildStructuredReviewMessage,
  REVIEW_SCHEMA,
  SOLUTION_VERDICT_SCHEMA,
} from "./exercise";
import {
  buildContinueMessage,
  buildFacetMessage,
  buildLessonMessage,
  CONTINUE_MESSAGE,
  describeLessonRequest,
  withoutVersionNote,
} from "./lesson";
import { buildBlindAnswerPrompt, buildMissingQuizPrompt, OPTION_VERDICTS_SCHEMA } from "./quiz";

const review = { task: "Sum the numbers.", inputs: [] as string[], language: "Russian" };

describe("review messages", () => {
  it.each([buildExerciseReviewMessage, buildStructuredReviewMessage])("name the task and the language", (build) => {
    const text = build(review);
    expect(text).toContain("The exercise was: Sum the numbers.");
    expect(text).toContain("Write");
    expect(text).toContain("Russian");
  });

  it.each([buildExerciseReviewMessage, buildStructuredReviewMessage])(
    "state a missing required construct as an established fact",
    (build) => {
      const text = build({ ...review, missingKeywords: ["or", "while"] });
      expect(text).toContain("ESTABLISHED BY THE APP");
      expect(text).toContain("`or`, `while`");
      expect(text).toContain("does NOT meet the task");
    }
  );

  it.each([buildExerciseReviewMessage, buildStructuredReviewMessage])(
    "state unmet requirements as an established fact and forbid praise",
    (build) => {
      const text = build({ ...review, unmet: ["The decorated function should return the result unchanged"] });
      expect(text).toContain("ESTABLISHED BY THE APP");
      expect(text).toContain('"The decorated function should return the result unchanged"');
      expect(text).toContain("Never say that all requirements are met");
    }
  );

  it.each([buildExerciseReviewMessage, buildStructuredReviewMessage])("state no facts when everything is fine", (build) => {
    expect(build(review)).not.toContain("ESTABLISHED BY THE APP");
  });

  it("a missing construct takes the place of the unmet list, never both", () => {
    const text = buildStructuredReviewMessage({ ...review, missingKeywords: ["or"], unmet: ["uses or"] });
    expect(text.match(/ESTABLISHED BY THE APP/g)).toHaveLength(1);
  });

  it("mention typed input values only when there are some", () => {
    expect(buildStructuredReviewMessage(review)).not.toContain("input() values");
    expect(buildStructuredReviewMessage({ ...review, inputs: ["5", "x"] })).toContain('["5","x"]');
  });
});

describe("schemas", () => {
  it("the review schema lists its fields in the order they are written", () => {
    expect(Object.keys(REVIEW_SCHEMA.properties)).toEqual(["verdict", "problems", "tips"]);
    expect(REVIEW_SCHEMA.required).toEqual(["verdict", "problems", "tips"]);
  });

  it("the verdict schema asks for a list of requirements with a flag", () => {
    expect(SOLUTION_VERDICT_SCHEMA.properties.requirements.items.required).toEqual(["requirement", "met"]);
  });

  it("the blind answer is worked out in words before any option is judged", () => {
    expect(Object.keys(OPTION_VERDICTS_SCHEMA.properties)).toEqual(["answer", "options"]);
    expect(Object.keys(OPTION_VERDICTS_SCHEMA.properties.options.items.properties)).toEqual(["number", "why", "correct"]);
  });
});

describe("buildSolutionVerdictPrompt", () => {
  it("shows the task, the code and the real run to the judge", () => {
    const text = buildSolutionVerdictPrompt("Print 1.", "print(1)", { exitCode: 0, stdout: "1\n", stderr: "" });
    expect(text).toContain("Task:\nPrint 1.");
    expect(text).toContain("Code:\nprint(1)");
    expect(text).toContain("exit code 0");
    expect(text).toContain("stdout: 1");
    expect(text).toContain("stderr: (nothing)");
  });

  it("says when nothing was printed", () => {
    expect(buildSolutionVerdictPrompt("t", "x = 1", { exitCode: 0, stdout: "  ", stderr: "" })).toContain("stdout: (nothing)");
  });
});

describe("quiz prompts", () => {
  it("lists the options by number and shows code and output when given", () => {
    const text = buildBlindAnswerPrompt({ question: "What prints?", options: ["a", "b"], code: "print('b')" }, "b\n");
    expect(text).toContain("0: a\n1: b");
    expect(text).toContain("Code:\nprint('b')");
    expect(text).toContain("Output of this code when it was run:\nb");
  });

  it("says that nothing was printed", () => {
    expect(buildBlindAnswerPrompt({ question: "q", options: ["a"], code: "x" }, "")).toContain("(nothing printed)");
  });

  it("asks for questions in the lesson language and quotes the lesson step", () => {
    const text = buildMissingQuizPrompt("LESSON TEXT", "Spanish");
    expect(text).toContain("Spanish");
    expect(text).toContain("Lesson step:\nLESSON TEXT");
  });
});

describe("lesson messages", () => {
  it("withoutVersionNote removes a Python version in brackets", () => {
    expect(withoutVersionNote("match statement (Python 3.10+)")).toBe("match statement");
    expect(withoutVersionNote("f-strings (3.6+)")).toBe("f-strings");
    expect(withoutVersionNote("plain")).toBe("plain");
  });

  it("the continue message is the base alone without a plan", () => {
    expect(buildContinueMessage([])).toBe(CONTINUE_MESSAGE);
  });

  it("the continue message lists the taught parts, the open ones and the recent trouble", () => {
    const text = buildContinueMessage(["int", "float"], ["float"], ["Quiz [float], wrong: x"]);
    expect(text).toContain("int; float");
    expect(text).toContain("NOT yet shown mastery of: float");
    expect(text).toContain("Quiz [float], wrong: x");
  });

  it("the facet message names the facet and the neighbours", () => {
    const text = buildFacetMessage("loops (Python 3.0+)", "Control flow", "PY-2", ["if"], ["functions"]);
    expect(text).toContain('Explain the facet "loops" of the topic "Control flow" (id: PY-2)');
    expect(text).toContain("Already taught to the student earlier in this topic");
    expect(text).toContain("if.");
    expect(text).toContain("Taught LATER");
    expect(text).toContain("functions.");
  });

  it("the facet message has no neighbour sentences without neighbours", () => {
    const text = buildFacetMessage("loops", "Control flow", "PY-2");
    expect(text).not.toContain("Already taught");
    expect(text).not.toContain("Taught LATER");
  });

  it("buildLessonMessage picks the builder by kind", () => {
    expect(buildLessonMessage({ kind: "continue", plan: [] })).toBe(CONTINUE_MESSAGE);
    expect(buildLessonMessage({ kind: "facet", facet: "f", topicName: "T", topicId: "PY-1", earlier: [], later: [] })).toContain(
      'facet "f"'
    );
    expect(buildLessonMessage({ kind: "topic-start", topicId: "PY-1", topic: null })).toContain("Explain the topic PY-1");
    const first = buildLessonMessage({
      kind: "topic-start",
      topicId: "PY-1",
      topic: { name: "Loops", subtopic: "for", attempts: 0, status: "not_started" },
    });
    expect(first).toContain('start the topic "Loops"');
    const again = buildLessonMessage({
      kind: "topic-start",
      topicId: "PY-1",
      topic: { name: "Loops", subtopic: "for", attempts: 2, status: "in_progress" },
    });
    expect(again).toContain("already started");
    expect(again).toContain("in_progress");
  });

  it("describeLessonRequest gives a short label for the log", () => {
    expect(describeLessonRequest({ kind: "continue", plan: [] })).toBe("continue the lesson");
    expect(describeLessonRequest({ kind: "facet", facet: "f", topicName: "T", topicId: "P", earlier: [], later: [] })).toBe('facet "f"');
    expect(describeLessonRequest({ kind: "topic-start", topicId: "PY-9", topic: null })).toBe("start of topic PY-9");
  });
});
