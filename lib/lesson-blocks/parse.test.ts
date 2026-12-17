import { describe, expect, it } from "vitest";
import { describeLessonBlock, parseLessonBlocks } from "./parse";

const THEORY =
  "A for loop repeats the actions for every item of a collection. The loop variable holds the current item on each pass, and the " +
  "indented block under the loop line runs once for each item until the collection is exhausted.\n\n" +
  "```python\nfor fruit in ['apple', 'banana']:\n    print(fruit)\n```\n\n" +
  "The loop above prints each fruit on its own line, so you see two lines of output when it runs.";
const quiz = (question: string, correct = 0) =>
  "```quiz\n" + JSON.stringify({ question, options: ["alpha", "beta", "gamma"], correctIndex: correct, explanation: "because" }) + "\n```";
const exercise = (instructions: string, starterCode = "# write here") =>
  "```exercise\n" + JSON.stringify({ instructions, starterCode }) + "\n```";

describe("parseLessonBlocks", () => {
  it("returns theory for plain markdown", () => {
    const blocks = parseLessonBlocks(THEORY);
    expect(blocks).toEqual([{ kind: "theory", markdown: THEORY }]);
  });

  it("returns nothing for an empty reply", () => {
    expect(parseLessonBlocks("")).toEqual([]);
    expect(parseLessonBlocks("   \n\n  ")).toEqual([]);
  });

  it("splits theory, a quiz and an exercise in order", () => {
    const blocks = parseLessonBlocks(`${THEORY}\n\n${quiz("Which one?")}\n\n${exercise("Print the numbers one to three.")}`);
    expect(blocks.map((b) => b.kind)).toEqual(["theory", "quiz", "exercise"]);
    const q = blocks[1];
    if (q.kind !== "quiz") throw new Error("not a quiz");
    expect(q.questions).toEqual([{ question: "Which one?", options: ["alpha", "beta", "gamma"], correctIndex: 0, explanation: "because" }]);
    const e = blocks[2];
    if (e.kind !== "exercise") throw new Error("not an exercise");
    expect(e.spec).toEqual({ instructions: "Print the numbers one to three.", starterCode: "# write here" });
  });

  it("merges quiz fences that follow each other into one quiz", () => {
    const blocks = parseLessonBlocks(`${THEORY}\n\n${quiz("First?")}\n${quiz("Second?")}`);
    const quizzes = blocks.filter((b) => b.kind === "quiz");
    expect(quizzes).toHaveLength(1);
    expect(quizzes[0].kind === "quiz" && quizzes[0].questions.map((q) => q.question)).toEqual(["First?", "Second?"]);
  });

  it("puts a quiz that ended up after the exercise in front of it", () => {
    const blocks = parseLessonBlocks(`${THEORY}\n\n${exercise("Print the numbers one to three.")}\n\n${quiz("Which one?")}`);
    expect(blocks.map((b) => b.kind)).toEqual(["theory", "quiz", "exercise"]);
  });

  it("reads a quiz block the model did not close before the next block", () => {
    const open = "```quiz\n" + JSON.stringify({ question: "Which one?", options: ["a", "b"], correctIndex: 1 }) + "\n";
    const blocks = parseLessonBlocks(`${THEORY}\n\n${open}\n${exercise("Print the numbers one to three.")}`);
    expect(blocks.map((b) => b.kind)).toEqual(["theory", "quiz", "exercise"]);
  });

  it("keeps a block whose JSON cannot be read as text, not as a card", () => {
    const blocks = parseLessonBlocks(`${THEORY}\n\n\`\`\`quiz\nthis is not json at all\n\`\`\``);
    expect(blocks.every((b) => b.kind === "theory")).toBe(true);
    expect(blocks.map((b) => (b.kind === "theory" ? b.markdown : "")).join("\n")).toContain("this is not json at all");
  });

  it("reads a fence that is cut off at the end of the reply", () => {
    const cut = "```exercise\n" + JSON.stringify({ instructions: "Print the numbers one to three.", starterCode: "# x" });
    const blocks = parseLessonBlocks(`${THEORY}\n\n${cut}`);
    expect(blocks.map((b) => b.kind)).toContain("exercise");
  });

  it("supports a question with several correct answers", () => {
    const multi =
      "```quiz\n" +
      JSON.stringify({ type: "multiple", question: "Select all", options: ["a", "b", "c"], correctIndexes: [0, 2] }) +
      "\n```";
    const blocks = parseLessonBlocks(`${THEORY}\n\n${multi}`);
    const q = blocks.find((b) => b.kind === "quiz");
    expect(q?.kind === "quiz" && q.questions[0]).toMatchObject({ type: "multiple", correctIndexes: [0, 2] });
  });

  it("drops a reasoning preamble before the lesson", () => {
    const blocks = parseLessonBlocks(`I must explain the facet now.\n\n${THEORY}`);
    expect(blocks.map((b) => (b.kind === "theory" ? b.markdown : "")).join("")).not.toContain("I must explain");
  });
});

describe("describeLessonBlock", () => {
  it("is empty for no block", () => {
    expect(describeLessonBlock(undefined)).toBe("");
  });

  it("returns the markdown of theory", () => {
    expect(describeLessonBlock({ kind: "theory", markdown: "text" })).toBe("text");
  });

  it("lists the questions, their code and options of a quiz without the answers", () => {
    const text = describeLessonBlock({
      kind: "quiz",
      questions: [{ question: "What prints?", code: "print(1)", options: ["1", "2"], correctIndex: 0, explanation: "secret" }],
    });
    expect(text).toContain("Question 1: What prints?");
    expect(text).toContain("print(1)");
    expect(text).toContain("Options: 1 | 2");
    expect(text).not.toContain("secret");
  });

  it("shows the task and the starter code of an exercise", () => {
    const text = describeLessonBlock({ kind: "exercise", spec: { instructions: "Sum it.", starterCode: "x = 1" }, intro: "Practice" });
    expect(text).toBe("Practice\n\nExercise: Sum it.\nStarter code:\nx = 1");
  });
});
