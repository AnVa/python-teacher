import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LessonBlock } from "@/lib/lesson-blocks";
import { repairMarkdownCode, runCheck, verifyLessonBlocks } from "./verify";

const log = vi.hoisted(() => ({ logEvent: vi.fn() }));
vi.mock("@/lib/logging/activity-log", () => log);
const deps = vi.hoisted(() => ({
  getUserLanguage: vi.fn(async () => "English"),
  repairBrokenCodeExamples: vi.fn(),
  repairNonEnglishCodeBlocks: vi.fn(),
  alignExamplesWithText: vi.fn(),
  generateMissingExercise: vi.fn(),
  prepareExerciseInput: vi.fn(),
  ensureSolvableExercise: vi.fn(),
  checkQuizAnswers: vi.fn(),
  recoverLetteredQuizzes: vi.fn(),
  runPythonCode: vi.fn(),
  isValidPythonSyntax: vi.fn(),
}));
vi.mock("@/lib/excel", () => ({ getUserLanguage: deps.getUserLanguage }));
vi.mock("@/lib/langchain/code-repair", () => ({
  repairBrokenCodeExamples: deps.repairBrokenCodeExamples,
  repairNonEnglishCodeBlocks: deps.repairNonEnglishCodeBlocks,
}));
vi.mock("@/lib/langchain/example-consistency", () => ({ alignExamplesWithText: deps.alignExamplesWithText }));
vi.mock("@/lib/langchain/exercise-guard", () => ({
  generateMissingExercise: deps.generateMissingExercise,
  prepareExerciseInput: deps.prepareExerciseInput,
}));
vi.mock("@/lib/langchain/exercise-solvability", () => ({ ensureSolvableExercise: deps.ensureSolvableExercise }));
vi.mock("@/lib/langchain/quiz-check", () => ({ checkQuizAnswers: deps.checkQuizAnswers }));
vi.mock("@/lib/langchain/quiz-recovery", () => ({ recoverLetteredQuizzes: deps.recoverLetteredQuizzes }));
vi.mock("@/lib/python/runner", () => ({ runPythonCode: deps.runPythonCode }));
vi.mock("@/lib/python/syntax", () => ({ isValidPythonSyntax: deps.isValidPythonSyntax }));

const theory: LessonBlock = { kind: "theory", markdown: "A lesson." };
const exercise = (starterCode = "# code"): LessonBlock => ({
  kind: "exercise",
  spec: { instructions: "Print five numbers.", starterCode },
});

// Every step passes its blocks through unchanged and reports no change, unless a test says otherwise.
beforeEach(() => {
  for (const mock of Object.values(deps)) mock.mockReset();
  deps.getUserLanguage.mockResolvedValue("English");
  deps.isValidPythonSyntax.mockResolvedValue(true);
  deps.prepareExerciseInput.mockResolvedValue(null);
  deps.ensureSolvableExercise.mockImplementation(async (spec: unknown) => ({ spec, replaced: false }));
  deps.alignExamplesWithText.mockImplementation(async (blocks: LessonBlock[]) => ({ blocks, fixed: 0 }));
  deps.recoverLetteredQuizzes.mockImplementation(async (blocks: LessonBlock[]) => ({ blocks, recovered: [] }));
  deps.checkQuizAnswers.mockImplementation(async (blocks: LessonBlock[]) => ({ blocks, dropped: 0, fixed: 0 }));
  deps.repairNonEnglishCodeBlocks.mockImplementation(async (blocks: LessonBlock[]) => ({ blocks, repaired: 0, unrepaired: 0 }));
  deps.repairBrokenCodeExamples.mockImplementation(async (blocks: LessonBlock[]) => ({
    blocks,
    repaired: 0,
    unrepaired: 0,
    outputsSynced: 0,
  }));
  deps.runPythonCode.mockResolvedValue({ stdout: "", stderr: "", exitCode: 0, timedOut: false, durationMs: 3 });
  log.logEvent.mockReset();
});

describe("runCheck", () => {
  it("returns the result of the run and notes a clean run in the log", async () => {
    const result = await runCheck("print(1)", "quiz question 1");
    expect(result.exitCode).toBe(0);
    expect(log.logEvent).toHaveBeenCalledWith(expect.stringContaining("✓ runs"), "success");
  });

  it("names the error of a failing run", async () => {
    deps.runPythonCode.mockResolvedValue({ stdout: "", stderr: "Traceback\nNameError: x", exitCode: 1, timedOut: false, durationMs: 1 });
    await runCheck("x");
    expect(log.logEvent).toHaveBeenCalledWith(expect.stringContaining("✗ NameError: x"), "info");
  });

  it("tells apart a timeout from endless output and from a skipped run", async () => {
    deps.runPythonCode.mockResolvedValue({ stdout: "", stderr: "", exitCode: null, timedOut: true, durationMs: 1 });
    await runCheck("input()");
    expect(log.logEvent).toHaveBeenLastCalledWith(expect.stringContaining("timed out"), "info");
    deps.runPythonCode.mockResolvedValue({ stdout: "", stderr: "", exitCode: null, timedOut: true, skipped: true, durationMs: 1 });
    await runCheck("import tkinter");
    expect(log.logEvent).toHaveBeenLastCalledWith(expect.stringContaining("⏭"), "info");
  });
});

describe("verifyLessonBlocks", () => {
  it("returns the blocks unchanged when every step finds nothing to fix", async () => {
    const blocks = [theory, exercise()];
    expect(await verifyLessonBlocks(blocks, "PY-1", "ann")).toEqual({ blocks, changed: false });
  });

  it("reduces a starter that holds the solution and reports the change", async () => {
    const solved = exercise("total = 0\nfor n in [1, 2]:\n    total += n\nprint(total)");
    const result = await verifyLessonBlocks([theory, solved], "PY-1", "ann");
    expect(result.changed).toBe(true);
    const block = result.blocks[1];
    expect(block.kind === "exercise" && block.spec.starterCode).not.toContain("print");
  });

  it("uses an input-ready starter when the exercise needs one", async () => {
    deps.prepareExerciseInput.mockResolvedValue("numbers = [1, 2, 3]\n");
    const result = await verifyLessonBlocks([theory, exercise()], "PY-1", "ann");
    const block = result.blocks[1];
    expect(block.kind === "exercise" && block.spec.starterCode).toBe("numbers = [1, 2, 3]\n");
    expect(result.changed).toBe(true);
  });

  it("replaces an exercise whose starter has a syntax error by a regenerated one", async () => {
    deps.isValidPythonSyntax.mockImplementation(async (code: string) => !code.includes("BROKEN"));
    deps.generateMissingExercise.mockResolvedValue('```exercise\n{"instructions": "New task.", "starterCode": "# fresh"}\n```');
    const result = await verifyLessonBlocks([theory, exercise("BROKEN (")], "PY-1", "ann");
    const block = result.blocks[1];
    expect(block.kind === "exercise" && block.spec).toEqual({ instructions: "New task.", starterCode: "# fresh" });
    expect(result.changed).toBe(true);
  });

  it("falls back to an empty scaffold when regenerating fails", async () => {
    deps.isValidPythonSyntax.mockImplementation(async (code: string) => !code.includes("BROKEN"));
    deps.generateMissingExercise.mockResolvedValue(null);
    const result = await verifyLessonBlocks([theory, exercise("BROKEN (")], "PY-1", "ann");
    const block = result.blocks[1];
    expect(block.kind === "exercise" && block.spec.starterCode).toBe("# Write your code here\n");
  });

  it("puts in the exercise that the solvability check replaced", async () => {
    deps.ensureSolvableExercise.mockResolvedValue({ spec: { instructions: "Solvable task." }, replaced: true });
    const result = await verifyLessonBlocks([theory, exercise()], "PY-1", "ann");
    const block = result.blocks[1];
    expect(block.kind === "exercise" && block.spec.instructions).toBe("Solvable task.");
    expect(result.changed).toBe(true);
  });

  it("does not run the exercise checks without a user, but still checks quizzes and code", async () => {
    await verifyLessonBlocks([theory, exercise()], "PY-1");
    expect(deps.ensureSolvableExercise).not.toHaveBeenCalled();
    expect(deps.checkQuizAnswers).toHaveBeenCalled();
    expect(deps.repairBrokenCodeExamples).toHaveBeenCalled();
  });

  it("reports a change when any later step changed something", async () => {
    deps.checkQuizAnswers.mockImplementation(async (blocks: LessonBlock[]) => ({ blocks, dropped: 1, fixed: 0 }));
    expect((await verifyLessonBlocks([theory], "PY-1", "ann")).changed).toBe(true);
    deps.checkQuizAnswers.mockImplementation(async (blocks: LessonBlock[]) => ({ blocks, dropped: 0, fixed: 0 }));
    deps.repairBrokenCodeExamples.mockImplementation(async (blocks: LessonBlock[]) => ({
      blocks,
      repaired: 0,
      unrepaired: 0,
      outputsSynced: 2,
    }));
    expect((await verifyLessonBlocks([theory], "PY-1", "ann")).changed).toBe(true);
  });

  it("returns the blocks it was given when a step fails, so a lesson is never lost to a failing check", async () => {
    deps.checkQuizAnswers.mockRejectedValue(new Error("helper down"));
    const blocks = [theory];
    expect(await verifyLessonBlocks(blocks, "PY-1", "ann")).toEqual({ blocks, changed: false });
  });
});

describe("repairMarkdownCode", () => {
  it("leaves text without a python block alone and does not check it", async () => {
    expect(await repairMarkdownCode("plain text")).toEqual({ markdown: "plain text", changed: false });
    expect(deps.repairBrokenCodeExamples).not.toHaveBeenCalled();
  });

  it("returns the repaired text", async () => {
    deps.repairBrokenCodeExamples.mockResolvedValue({
      blocks: [{ kind: "theory", markdown: "```python\nprint(1)\n```" }],
      repaired: 1,
      unrepaired: 0,
      outputsSynced: 0,
    });
    expect(await repairMarkdownCode("```python\nprint(1\n```")).toEqual({ markdown: "```python\nprint(1)\n```", changed: true });
  });

  it("returns the text unchanged when the repair fails", async () => {
    deps.repairBrokenCodeExamples.mockRejectedValue(new Error("down"));
    expect(await repairMarkdownCode("```python\nx\n```")).toEqual({ markdown: "```python\nx\n```", changed: false });
  });
});
