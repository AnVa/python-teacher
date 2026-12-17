import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LessonBlock, QuizQuestionSpec } from "@/lib/lesson-blocks";
import { logEvent } from "@/lib/logging/activity-log";
import { checkQuizAnswers } from "./quiz-check";

vi.mock("@/lib/logging/activity-log", () => ({ logEvent: vi.fn() }));
const deps = vi.hoisted(() => ({
  replies: new Map<string, unknown[]>(),
  calls: [] as string[],
  runPythonCode: vi.fn(),
  generateQuizQuestions: vi.fn(),
}));
vi.mock("@/lib/ollama/config", () => ({
  createHelperModel: (label: string) => ({
    invoke: async () => {
      deps.calls.push(label);
      const queue = deps.replies.get(label) ?? [];
      const next = queue.length > 0 ? queue.shift() : undefined;
      if (next instanceof Error) throw next;
      return { content: typeof next === "string" ? next : JSON.stringify(next ?? {}) };
    },
  }),
}));
vi.mock("@/lib/python/runner", () => ({ runPythonCode: deps.runPythonCode }));
vi.mock("@/lib/langchain/exercise-guard", () => ({ generateQuizQuestions: deps.generateQuizQuestions }));

// The helper answers, in order, per label: "quiz check" is the blind answer (and the question repair), "quiz options" the twin check.
const reply = (label: string, ...answers: unknown[]) => deps.replies.set(label, [...(deps.replies.get(label) ?? []), ...answers]);
const verdicts = (...correct: number[]) => ({
  answer: "a",
  options: [0, 1, 2, 3].map((number) => ({ number, why: "w", correct: correct.includes(number) })),
});
const blind = (...correct: number[]) => reply("quiz check", verdicts(...correct));
const fits = (same_kind: boolean) => reply("quiz fit", { same_kind });

const q = (over: Partial<QuizQuestionSpec> = {}): QuizQuestionSpec => ({
  question: "Which function returns False for an empty string?",
  options: ["bool('')", "str()", "int()", "float()"],
  correctIndex: 0,
  explanation: "because",
  ...over,
});
const theory: LessonBlock = { kind: "theory", markdown: "A lesson about truthiness in Python." };
const quiz = (...questions: QuizQuestionSpec[]): LessonBlock[] => [theory, { kind: "quiz", questions }];
const questionsOf = (blocks: LessonBlock[]) => blocks.flatMap((b) => (b.kind === "quiz" ? b.questions : []));

beforeEach(() => {
  deps.replies.clear();
  deps.calls.length = 0;
  deps.runPythonCode.mockReset().mockResolvedValue({ stdout: "", stderr: "", exitCode: 0, timedOut: false });
  deps.generateQuizQuestions.mockReset().mockResolvedValue(null);
  fits(true);
});

describe("checkQuizAnswers", () => {
  it("keeps a question the helper answers the same way, with no twin option", async () => {
    blind(0);
    reply("quiz options", { same: [] });
    const result = await checkQuizAnswers(quiz(q()));
    expect(questionsOf(result.blocks)).toEqual([q()]);
    expect(result).toMatchObject({ dropped: 0, fixed: 0 });
  });

  it("repairs a question whose marked answer the helper contradicts, by rewording only the question", async () => {
    blind(2);
    reply("quiz check", "Which function returns an empty string?", verdicts(0));
    const result = await checkQuizAnswers(quiz(q()));
    const [fixed] = questionsOf(result.blocks);
    expect(fixed.question).toBe("Which function returns an empty string?");
    expect(fixed.options).toEqual(q().options);
    expect(fixed.correctIndex).toBe(0);
    expect(result.fixed).toBe(1);
  });

  it("keeps the question as written when it cannot be repaired, instead of dropping it", async () => {
    blind(2);
    reply("quiz check", "Which one?", verdicts(3));
    const result = await checkQuizAnswers(quiz(q()));
    expect(questionsOf(result.blocks)).toEqual([q()]);
    expect(result).toMatchObject({ dropped: 0, fixed: 0 });
  });

  it("turns a question with several right options, the marked one among them, into a checkbox question", async () => {
    blind(0, 1);
    const result = await checkQuizAnswers(quiz(q()));
    const [fixed] = questionsOf(result.blocks);
    expect(fixed).toMatchObject({ type: "multiple", correctIndexes: [0, 1] });
    expect(fixed).not.toHaveProperty("correctIndex");
    expect(result.fixed).toBe(1);
  });

  it("does not turn a question into a checkbox question when every option is right", async () => {
    blind(0, 1, 2, 3);
    const result = await checkQuizAnswers(quiz(q()));
    expect(questionsOf(result.blocks)[0]).toEqual(q());
  });

  it("treats a marked option that has a twin as several right options", async () => {
    blind(0);
    reply("quiz options", { same: [[0, 2]] });
    reply("quiz options confirm", "yes");
    const result = await checkQuizAnswers(quiz(q()));
    expect(questionsOf(result.blocks)[0]).toEqual(q());
    expect(result.fixed).toBe(0);
  });

  it("is not fooled by a twin that the helper confirms is not one", async () => {
    blind(0);
    reply("quiz options", {
      same: [
        [0, 0],
        [1, 2],
      ],
    });
    const result = await checkQuizAnswers(quiz(q()));
    expect(questionsOf(result.blocks)[0]).toEqual(q());
  });

  it("keeps the question when the helper is down", async () => {
    reply("quiz check", new Error("ollama down"));
    const result = await checkQuizAnswers(quiz(q()));
    expect(questionsOf(result.blocks)).toEqual([q()]);
  });

  it("replaces a question that points at code it does not have by a fresh one from the lesson text", async () => {
    const fresh = q({ question: "What does bool('') give?", correctIndex: 1 });
    deps.generateQuizQuestions.mockResolvedValue([fresh]);
    blind(1);
    reply("quiz options", { same: [] });
    const result = await checkQuizAnswers(quiz(q({ question: "What will the following code print?" })), "English");
    expect(deps.generateQuizQuestions).toHaveBeenCalledWith(expect.stringContaining("truthiness"), "English");
    expect(questionsOf(result.blocks)[0].question).toBe("What does bool('') give?");
    expect(result.fixed).toBe(1);
  });

  it("drops a question that points at code it does not have when the quiz has others and no replacement can be made", async () => {
    blind(0);
    reply("quiz options", { same: [] });
    const result = await checkQuizAnswers(quiz(q({ question: "What does this code print?" }), q()));
    expect(questionsOf(result.blocks)).toHaveLength(1);
    expect(result.dropped).toBe(1);
  });

  it("replaces a question whose code gives the answer away", async () => {
    const leaking = q({
      question: "Which call sorts the list?",
      code: "result = sorted(items)",
      options: ["sorted", "min", "max"],
      correctIndex: 0,
    });
    const fresh = q({ question: "Which call finds the smallest item?", options: ["min", "max", "sum"], correctIndex: 0 });
    deps.generateQuizQuestions.mockResolvedValue([fresh]);
    blind(0);
    reply("quiz options", { same: [] });
    const result = await checkQuizAnswers(quiz(leaking));
    expect(questionsOf(result.blocks)[0].question).toBe("Which call finds the smallest item?");
  });

  it("rewords a question that does not fit its options when the reworded one fits", async () => {
    // the fit check says no, the reworded question comes back, the fit check says yes
    deps.replies.set("quiz fit", [{ same_kind: false }, "Which definition is right?", { same_kind: true }]);
    blind(0);
    reply("quiz options", { same: [] });
    const result = await checkQuizAnswers(quiz(q({ question: "Which call?" })));
    expect(questionsOf(result.blocks)[0].question).toBe("Which definition is right?");
    expect(result.fixed).toBe(1);
  });

  it("leaves a question about the output of code to the run-based check, without asking the helper", async () => {
    const result = await checkQuizAnswers(
      quiz(q({ question: "What does this code print?", code: "print(1)", options: ["1", "2"], correctIndex: 0 }))
    );
    expect(questionsOf(result.blocks)[0].correctIndex).toBe(0);
    expect(deps.calls).not.toContain("quiz check");
  });

  it("gives the helper the real output when it answers a question about the code", async () => {
    deps.runPythonCode.mockResolvedValue({ stdout: "False\n", stderr: "", exitCode: 0, timedOut: false });
    blind(1);
    const spec = q({
      question: "Which value does the expression have?",
      code: "x = bool([])",
      options: ["True", "no value", "maybe"],
      correctIndex: 1,
    });
    const result = await checkQuizAnswers(quiz(spec));
    expect(deps.runPythonCode).toHaveBeenCalledWith("x = bool([])");
    expect(questionsOf(result.blocks)).toHaveLength(1);
  });

  it("does not touch a quiz block that has no single-answer question to check", async () => {
    const multiple = q({ type: "multiple", correctIndex: undefined, correctIndexes: [0, 1] });
    blind(0, 1);
    const result = await checkQuizAnswers(quiz(multiple));
    expect(questionsOf(result.blocks)[0]).toEqual(multiple);
  });

  it("passes theory and exercise blocks through", async () => {
    const exercise: LessonBlock = { kind: "exercise", spec: { instructions: "i" } };
    const result = await checkQuizAnswers([theory, exercise]);
    expect(result.blocks).toEqual([theory, exercise]);
  });
});

describe("checkQuizAnswers when the helper is unsure, silent or broken", () => {
  const POINTS_AT_MISSING_CODE = "What does this code print?";
  const logged = () =>
    vi
      .mocked(logEvent)
      .mock.calls.map(([message]) => message)
      .join("\n");
  beforeEach(() => vi.mocked(logEvent).mockClear());

  it("keeps the question when the suspected twin is not confirmed", async () => {
    blind(0);
    reply("quiz options", { same: [[0, 2]] });
    reply("quiz options confirm", "no");
    const result = await checkQuizAnswers(quiz(q()));
    expect(questionsOf(result.blocks)).toEqual([q()]);
    expect(deps.calls).toContain("quiz options confirm");
    expect(logged()).toBe("");
  });

  it.each([
    ["has no list", {}],
    ["fails", new Error("ollama down")],
  ])("assumes there is no twin when the twin check %s", async (_case, answer) => {
    blind(0);
    reply("quiz options", answer);
    const result = await checkQuizAnswers(quiz(q()));
    expect(questionsOf(result.blocks)).toEqual([q()]);
    expect(logged()).toBe("");
  });

  it("keeps the question when the blind answer has no list of options", async () => {
    reply("quiz check", {});
    const result = await checkQuizAnswers(quiz(q()));
    expect(questionsOf(result.blocks)).toEqual([q()]);
    expect(deps.calls).not.toContain("quiz options");
  });

  it.each([
    ["is the same", q().question],
    ["is empty", " "],
    ["is far too long", "x".repeat(301)],
  ])("does not accept a repaired question that %s", async (_case, repaired) => {
    blind(2);
    reply("quiz check", repaired);
    const result = await checkQuizAnswers(quiz(q()));
    expect(questionsOf(result.blocks)).toEqual([q()]);
    expect(logged()).toContain("looks wrong to the helper");
  });

  it("treats a question as fitting its options when the fit check fails", async () => {
    deps.replies.set("quiz fit", [new Error("ollama down")]);
    blind(0);
    const result = await checkQuizAnswers(quiz(q()));
    expect(questionsOf(result.blocks)).toEqual([q()]);
    expect(deps.calls.filter((label) => label === "quiz fit")).toHaveLength(1);
  });

  it.each([
    ["is the same", [q().question]],
    ["does not fit either", ["Which definition is right?", { same_kind: false }]],
    ["never comes", [new Error("ollama down")]],
  ])("keeps a question that does not fit its options when the reworded one %s", async (_case, answers) => {
    deps.replies.set("quiz fit", [{ same_kind: false }, ...answers]);
    blind(0);
    const result = await checkQuizAnswers(quiz(q()));
    expect(questionsOf(result.blocks)).toEqual([q()]);
    expect(result.fixed).toBe(0);
    expect(logged()).toContain("could not be reworded");
  });

  it("keeps the only question of a quiz even when it points at missing code and cannot be replaced", async () => {
    const broken = q({ question: POINTS_AT_MISSING_CODE });
    blind(0);
    const result = await checkQuizAnswers([{ kind: "quiz", questions: [broken] }]);
    expect(questionsOf(result.blocks)).toEqual([broken]);
    expect(result.dropped).toBe(0);
    // Without lesson text there is nothing to write a replacement from.
    expect(deps.generateQuizQuestions).not.toHaveBeenCalled();
  });

  it("replaces a question about a function that is not shown, but not by one with the same defect", async () => {
    const unknown = q({ question: "What does greet('Ann') return?" });
    const fresh = q({ question: "Which value is falsy?" });
    deps.generateQuizQuestions.mockResolvedValueOnce([fresh]);
    blind(0);
    expect(questionsOf((await checkQuizAnswers(quiz(unknown))).blocks)[0].question).toBe(fresh.question);

    deps.generateQuizQuestions.mockRejectedValueOnce(new Error("ollama down"));
    blind(0);
    expect(questionsOf((await checkQuizAnswers(quiz(unknown))).blocks)).toEqual([unknown]);

    deps.generateQuizQuestions.mockResolvedValueOnce([q({ question: "What does farewell('Ann') return?" })]);
    blind(0);
    expect(questionsOf((await checkQuizAnswers(quiz(unknown))).blocks)).toEqual([unknown]);
  });

  it("only reports a checkbox question whose marked answers differ from the helper's", async () => {
    const multiple = q({ type: "multiple", correctIndex: undefined, correctIndexes: [0, 1] });
    blind(2);
    const result = await checkQuizAnswers(quiz(multiple));
    expect(questionsOf(result.blocks)).toEqual([multiple]);
    expect(result.fixed).toBe(0);
    expect(logged()).toContain("helper: 2; marked: 0, 1");
  });

  it("leaves a question with no marked answer alone", async () => {
    const unmarked = q({ correctIndex: undefined });
    const result = await checkQuizAnswers(quiz(unmarked));
    expect(questionsOf(result.blocks)).toEqual([unmarked]);
    expect(deps.calls).not.toContain("quiz check");
  });

  it.each([
    ["fails", { stdout: "", stderr: "NameError", exitCode: 1, timedOut: false }],
    ["prints one of the options", { stdout: "True\n", stderr: "", exitCode: 0, timedOut: false }],
  ])("does not ask the helper about code that %s", async (_case, run) => {
    deps.runPythonCode.mockResolvedValue(run);
    const spec = q({ question: "Which value does x have?", code: "x = bool([])", options: ["True", "no value"], correctIndex: 1 });
    const result = await checkQuizAnswers(quiz(spec));
    expect(questionsOf(result.blocks)).toEqual([spec]);
    expect(deps.calls).not.toContain("quiz check");
  });

  describe("when every question was dropped", () => {
    const allBroken = () => quiz(q({ question: POINTS_AT_MISSING_CODE }), q({ question: "What will the following code print?" }));

    it("makes a new quiz from the lesson text", async () => {
      const fresh = q({ question: "Which value is falsy?" });
      deps.generateQuizQuestions.mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValueOnce([fresh]);
      const result = await checkQuizAnswers(allBroken());
      expect(questionsOf(result.blocks)).toEqual([fresh]);
      expect(result).toMatchObject({ dropped: 2, fixed: 1 });
    });

    it("keeps the quiz as written when there is no replacement, never an empty one", async () => {
      const blocks = allBroken();
      const result = await checkQuizAnswers(blocks);
      expect(result.blocks).toEqual(blocks);
    });
  });
});
