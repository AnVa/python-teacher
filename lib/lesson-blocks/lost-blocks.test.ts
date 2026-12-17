import { describe, expect, it } from "vitest";
import {
  extractLostQuizBlocks,
  extractScaffoldStarterCode,
  looksLikeLostExercise,
  promoteLostExercises,
  promoteLostInteractiveBlocks,
  splitNumberedTasks,
  splitOffLetteredQuiz,
  toExerciseBlock,
  tryMergeForwardLostExercise,
} from "./lost-blocks";
import type { LessonBlock } from "./types";

const theory = (markdown: string): LessonBlock => ({ kind: "theory", markdown });

describe("looksLikeLostExercise", () => {
  it("recognises a task written as plain text with code and a submit phrase, in three languages", () => {
    expect(looksLikeLostExercise("Now try it yourself.\n```python\n# your code\n```")).toBe(true);
    expect(looksLikeLostExercise("Твоя очередь!\n```python\n# твой код\n```")).toBe(true);
    expect(looksLikeLostExercise("Tu turno:\n```python\n# tu código\n```")).toBe(true);
  });

  it("without code needs both a task label and a submit phrase", () => {
    expect(looksLikeLostExercise("Exercise 1: write a function that adds two numbers.")).toBe(true);
    expect(looksLikeLostExercise("Exercise 1: add two numbers.")).toBe(false);
  });

  it("ignores ordinary theory", () => {
    expect(looksLikeLostExercise("A loop repeats actions.\n```python\nfor i in range(3): pass\n```")).toBe(false);
  });
});

describe("tryMergeForwardLostExercise", () => {
  it("merges a task label with the theory block that holds the rest of the task", () => {
    const blocks = [theory("## Exercise 1"), theory("Write a program that prints five numbers.\n```python\n# code\n```")];
    const merged = tryMergeForwardLostExercise(blocks, 0);
    expect(merged?.endIndex).toBe(1);
    expect(merged?.markdown).toContain("Exercise 1");
  });

  it("does nothing when the block is complete alone or has no label", () => {
    expect(tryMergeForwardLostExercise([theory("Try it yourself\n```python\nx\n```"), theory("more")], 0)).toBeNull();
    expect(tryMergeForwardLostExercise([theory("Just text"), theory("more")], 0)).toBeNull();
  });
});

describe("extractScaffoldStarterCode and toExerciseBlock", () => {
  it("takes a comment-only code block as the starter and the rest as the instructions", () => {
    expect(extractScaffoldStarterCode("Print five numbers.\n```python\n# your code here\n```\nGood luck")).toEqual({
      instructions: "Print five numbers.\n\nGood luck",
      starterCode: "# your code here\n",
    });
  });

  it("returns null when the block has real code", () => {
    expect(extractScaffoldStarterCode("```python\nx = 1\n```")).toBeNull();
  });

  it("builds an exercise from text with a scaffold", () => {
    expect(toExerciseBlock("Print five numbers.\n```python\n# your code\n```")).toEqual({
      kind: "exercise",
      spec: { instructions: "Print five numbers.", starterCode: "# your code\n" },
    });
  });

  it("builds an exercise from plain text", () => {
    expect(toExerciseBlock("Write a function.")).toEqual({ kind: "exercise", spec: { instructions: "Write a function." } });
  });

  it("does not leave a solution in the starter", () => {
    const block = toExerciseBlock("Sum it.\n```python\ntotal = 0\nfor n in [1, 2]:\n    total += n\nprint(total)\n```");
    expect(block.kind === "exercise" && block.spec.starterCode).not.toContain("print");
  });
});

describe("splitNumberedTasks", () => {
  it("splits several numbered tasks", () => {
    const tasks = splitNumberedTasks("Intro\n\nTask 1: add\n\nTask 2: subtract\nmore");
    expect(tasks).toHaveLength(2);
    expect(tasks[0]).toContain("Intro");
    expect(tasks[1].startsWith("Task 2")).toBe(true);
  });

  it("returns the text unchanged for fewer than two tasks", () => {
    expect(splitNumberedTasks("Task 1: add")).toEqual(["Task 1: add"]);
  });
});

describe("splitOffLetteredQuiz", () => {
  it("separates a lettered quiz at the end from the text before it", () => {
    const text = "Exercise: write code.\n\nWhat type is 5?\nA) int\nB) str";
    expect(splitOffLetteredQuiz(text)).toEqual({ rest: "Exercise: write code.", quiz: "What type is 5?\nA) int\nB) str" });
  });

  it("returns null without lettered options", () => {
    expect(splitOffLetteredQuiz("No options here")).toBeNull();
  });
});

describe("promoteLostExercises", () => {
  it("turns a lost exercise into an exercise block", () => {
    const result = promoteLostExercises([theory("Your turn! Write a program that prints 1.\n```python\n# code\n```")]);
    expect(result.map((b) => b.kind)).toEqual(["exercise"]);
  });

  it("leaves a block alone when an exercise follows it", () => {
    const blocks: LessonBlock[] = [theory("Your turn: write a program"), { kind: "exercise", spec: { instructions: "x" } }];
    expect(promoteLostExercises(blocks)).toEqual(blocks);
  });
});

describe("extractLostQuizBlocks", () => {
  const payload = JSON.stringify({ quiz: [{ question: "Q?", options: ["a", "b"], correctOptionIndex: 0 }] });

  it("finds a quiz hidden in a json fence", () => {
    const blocks = extractLostQuizBlocks(`Text before.\n\`\`\`json\n${payload}\n\`\`\`\nText after.`);
    expect(blocks.map((b) => b.kind)).toEqual(["theory", "quiz", "theory"]);
  });

  it("returns the text unchanged when there is no quiz", () => {
    expect(extractLostQuizBlocks('```json\n{"a": 1}\n```')).toEqual([theory('```json\n{"a": 1}\n```')]);
  });

  it("leaves quiz and exercise fences to the main parser", () => {
    const text = `\`\`\`quiz\n${payload}\n\`\`\``;
    expect(extractLostQuizBlocks(text)).toEqual([theory(text)]);
  });
});

describe("extractLostQuizBlocks limits", () => {
  it("does not recover a bare JSON array in a fence, only an object (a wrapper or a single question)", () => {
    const text = '```json\n[{"question": "Q?", "options": ["a", "b"], "correctIndex": 1}]\n```';
    expect(extractLostQuizBlocks(text)).toEqual([theory(text)]);
  });
});

describe("promoteLostInteractiveBlocks", () => {
  it("applies both recoveries", () => {
    const payload = JSON.stringify({ questions: [{ question: "Q?", options: ["a", "b"], correctIndex: 1 }] });
    const result = promoteLostInteractiveBlocks([
      theory(`\`\`\`json\n${payload}\n\`\`\``),
      theory("Try it yourself\n```python\n# code\n```"),
    ]);
    expect(result.map((b) => b.kind)).toEqual(["quiz", "exercise"]);
  });
});
