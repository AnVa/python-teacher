import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LessonBlock } from "@/lib/lesson-blocks";
import { generateMissingExercise, generateMissingQuiz, generateQuizQuestions, prepareExerciseInput } from "./exercise-guard";
import { ensureSolvableExercise } from "./exercise-solvability";
import { recoverLetteredQuizzes } from "./quiz-recovery";
import { generateSampleInputs } from "./sample-inputs";

const deps = vi.hoisted(() => ({
  replies: new Map<string, unknown[]>(),
  calls: [] as string[],
  logEvent: vi.fn(),
  checkCodeRuns: vi.fn(),
  isValidPythonSyntax: vi.fn(),
}));
vi.mock("@/lib/logging/activity-log", () => ({ logEvent: deps.logEvent }));
vi.mock("@/lib/python/check-code", () => ({ checkCodeRuns: deps.checkCodeRuns }));
vi.mock("@/lib/python/syntax", () => ({ isValidPythonSyntax: deps.isValidPythonSyntax }));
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

const reply = (label: string, ...answers: unknown[]) => deps.replies.set(label, [...(deps.replies.get(label) ?? []), ...answers]);
const calls = (label: string) => deps.calls.filter((c) => c === label).length;

beforeEach(() => {
  deps.replies.clear();
  deps.calls.length = 0;
  deps.logEvent.mockReset();
  deps.checkCodeRuns.mockReset();
  deps.isValidPythonSyntax.mockReset().mockResolvedValue(true);
});

describe("generateMissingExercise", () => {
  it("wraps a valid exercise into an exercise block, with or without a fence around it", async () => {
    reply("missing exercise", '```json\n{"instructions":"Print 1","starterCode":"# code"}\n```');
    const block = await generateMissingExercise("lesson", "request", "English");
    expect(block).toBe('```exercise\n{"instructions":"Print 1","starterCode":"# code"}\n```');
    reply("missing exercise", { instructions: "Print 2" });
    expect(await generateMissingExercise("l", "r", "English")).toContain('"starterCode":""');
  });

  it("tries a second time after a failure or an empty task, then gives up", async () => {
    reply("missing exercise", new Error("down"), { instructions: "  " });
    expect(await generateMissingExercise("l", "r", "English")).toBeNull();
    expect(calls("missing exercise")).toBe(2);
    reply("missing exercise", "garbage", { instructions: "Do it" });
    expect(await generateMissingExercise("l", "r", "English")).not.toBeNull();
  });
});

describe("prepareExerciseInput", () => {
  it("does nothing when the task does not claim prepared data, without calling the model", async () => {
    expect(await prepareExerciseInput("Print the sum of two numbers", "# code")).toBeNull();
    expect(calls("prepared data")).toBe(0);
  });

  it("puts the definition lines above the starter code", async () => {
    reply("prepared data", "```python\ndata = [1, 2]\n```");
    expect(await prepareExerciseInput("The list data is already defined.", "  # sum it")).toBe("data = [1, 2]\n\n# sum it");
  });

  it("says nothing when the model answers OK, nothing, bad syntax, or fails", async () => {
    const task = "The variable x is already defined.";
    reply("prepared data", "OK", "", "x = (", new Error("down"));
    deps.isValidPythonSyntax.mockResolvedValueOnce(false);
    expect(await prepareExerciseInput(task, "s")).toBeNull();
    expect(await prepareExerciseInput(task, "s")).toBeNull();
    expect(await prepareExerciseInput(task, "s")).toBeNull();
    expect(await prepareExerciseInput(task, "s")).toBeNull();
  });

  it("recognises the claim in Russian and Spanish too", async () => {
    reply("prepared data", "x = 1", "x = 1");
    expect(await prepareExerciseInput("Переменная x уже задана.", "s")).not.toBeNull();
    expect(await prepareExerciseInput("La variable x ya está definida.", "s")).not.toBeNull();
  });
});

describe("generateQuizQuestions and generateMissingQuiz", () => {
  const question = { question: "What is 1 + 1?", options: ["1", "2", "3"], correctIndex: 1, explanation: "Two." };

  it("returns the questions the model gave, as quiz blocks for the text version", async () => {
    reply("missing quiz", JSON.stringify(question), JSON.stringify(question));
    expect(await generateQuizQuestions("l", "English")).toEqual([expect.objectContaining({ question: question.question })]);
    const text = await generateMissingQuiz("l", "English");
    expect(text).toMatch(/^```quiz\n\{[\s\S]*\}\n```$/);
  });

  it("tries twice, logging each failure, and then gives up", async () => {
    reply("missing quiz", "not json", JSON.stringify({ nonsense: true }));
    expect(await generateMissingQuiz("l", "English")).toBeNull();
    expect(calls("missing quiz")).toBe(2);
    expect(deps.logEvent).toHaveBeenCalledTimes(2);
  });
});

describe("recoverLetteredQuizzes", () => {
  const prose = "What type will x have?\n\nA) int\nB) str\nC) float\nD) list";
  const spec = { question: "What type will x have?", options: ["int", "str", "float", "list"], correctIndex: 0, explanation: "int." };

  it("turns a quiz written as prose into a quiz block and reports it", async () => {
    reply("quiz recovery", JSON.stringify(spec));
    const blocks: LessonBlock[] = [
      { kind: "theory", markdown: "Intro" },
      { kind: "theory", markdown: prose },
    ];
    const result = await recoverLetteredQuizzes(blocks);
    expect(result.recovered).toEqual([{ question: spec.question }]);
    expect(result.blocks[0]).toEqual(blocks[0]);
    expect(result.blocks[1]).toMatchObject({ kind: "quiz", questions: [expect.objectContaining({ correctIndex: 0 })] });
    expect(calls("quiz recovery")).toBe(1);
  });

  it("leaves the block alone when the model fails or answers with something unusable", async () => {
    reply("quiz recovery", new Error("down"), "no json here");
    const blocks: LessonBlock[] = [{ kind: "theory", markdown: prose }];
    expect((await recoverLetteredQuizzes(blocks)).blocks).toEqual(blocks);
    expect((await recoverLetteredQuizzes(blocks)).recovered).toEqual([]);
  });

  it("does not call the model for ordinary blocks", async () => {
    await recoverLetteredQuizzes([{ kind: "theory", markdown: "Plain text" }]);
    expect(calls("quiz recovery")).toBe(0);
  });
});

describe("generateSampleInputs", () => {
  it("returns nothing without asking when the program has no input()", async () => {
    expect(await generateSampleInputs("print(1)")).toEqual([]);
    expect(calls("input() values")).toBe(0);
  });

  it("returns the values as text, at most six", async () => {
    reply("input() values", 'Here: ["Ann", 5, "x", "y", "z", "w", "extra"]');
    expect(await generateSampleInputs("a = input()")).toEqual(["Ann", "5", "x", "y", "z", "w"]);
  });

  it("returns an empty list when the answer is not a list, not JSON, or the call fails", async () => {
    reply("input() values", "no list", "[1,", new Error("down"));
    for (let i = 0; i < 3; i++) expect(await generateSampleInputs("input()", "task")).toEqual([]);
  });
});

describe("ensureSolvableExercise", () => {
  const spec = { instructions: "Print the sum of two numbers", starterCode: "# code" };
  const solution = "```python\nprint(1 + 2)\n```";

  it("keeps an exercise that has no contradiction and a working solution", async () => {
    reply("exercise contradiction", { contradictory: false });
    reply("exercise check", solution);
    deps.checkCodeRuns.mockResolvedValue({ valid: true });
    expect(await ensureSolvableExercise(spec, "lesson", "English")).toEqual({ spec, replaced: false });
    expect(deps.checkCodeRuns).toHaveBeenCalledWith("print(1 + 2)", spec.instructions);
  });

  it("tells the second attempt what the first one got wrong", async () => {
    reply("exercise contradiction", { contradictory: false });
    reply("exercise check", "", solution);
    deps.checkCodeRuns.mockResolvedValue({ valid: true });
    expect((await ensureSolvableExercise(spec, "l", "English")).replaced).toBe(false);
    expect(calls("exercise check")).toBe(2);
  });

  it("replaces an exercise that cannot be solved with a checked one", async () => {
    reply("exercise contradiction", { contradictory: false }, { contradictory: false });
    reply("exercise check", solution, solution, solution);
    deps.checkCodeRuns
      .mockResolvedValueOnce({ valid: false, error: "NameError" })
      .mockResolvedValueOnce({ valid: false, error: "NameError" })
      .mockResolvedValue({ valid: true });
    reply("missing exercise", { instructions: "New task", starterCode: "" });
    const result = await ensureSolvableExercise(spec, "l", "English");
    expect(result.replaced).toBe(true);
    expect(result.spec.instructions).toBe("New task");
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("replaced an unsolvable exercise"), "success");
  });

  it("replaces an exercise whose requirements contradict each other, and says why", async () => {
    reply("exercise contradiction", { contradictory: true, reason: "both < 5 and > 10" }, { contradictory: false });
    reply("exercise check", solution);
    deps.checkCodeRuns.mockResolvedValue({ valid: true });
    reply("missing exercise", { instructions: "Fresh task" });
    const result = await ensureSolvableExercise(spec, "l", "English");
    expect(result.replaced).toBe(true);
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("both < 5 and > 10"), "error");
  });

  it("keeps the original when the replacement cannot be verified, or nothing can be generated", async () => {
    reply("exercise contradiction", { contradictory: true, reason: "x" });
    reply("missing exercise", "bad", "bad");
    expect(await ensureSolvableExercise(spec, "l", "English")).toEqual({ spec, replaced: false });
  });

  it("keeps the exercise when the helper is unavailable", async () => {
    deps.checkCodeRuns.mockRejectedValue(new Error("down"));
    reply("exercise contradiction", new Error("down"));
    reply("exercise check", solution);
    expect(await ensureSolvableExercise(spec, "l", "English")).toEqual({ spec, replaced: false });
  });
});
