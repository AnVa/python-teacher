import { describe, expect, it } from "vitest";
import {
  dropDuplicateTaskText,
  dropTrailingAnswerChatter,
  isContentFreeTheory,
  mergeLeadInLabels,
  moveDanglingHeadings,
  stripTrailingMenuParagraph,
} from "./cleanup";
import type { LessonBlock } from "./types";

const theory = (markdown: string): LessonBlock => ({ kind: "theory", markdown });
const quiz = (): LessonBlock => ({ kind: "quiz", questions: [{ question: "Q?", options: ["a", "b"], correctIndex: 0 }] });
const exercise = (instructions = "Print five numbers."): LessonBlock => ({ kind: "exercise", spec: { instructions, starterCode: "" } });
const longText = "A long explanation that carries real content and goes on for a while so it is not a label. ".repeat(4).trim();

describe("isContentFreeTheory", () => {
  it("is true for dividers and blank lines only", () => {
    expect(isContentFreeTheory("---\n\n***")).toBe(true);
  });

  it("is false when there is text", () => {
    expect(isContentFreeTheory("---\ntext")).toBe(false);
  });
});

describe("dropTrailingAnswerChatter", () => {
  it("drops a short closing paragraph after a quiz", () => {
    const blocks = [theory(longText), quiz(), theory("Great, now check the answers above!")];
    expect(dropTrailingAnswerChatter(blocks)).toHaveLength(2);
  });

  it("drops any trailing text after an exercise, however long", () => {
    const blocks = [theory(longText), exercise(), theory(`${longText} ${longText}`)];
    expect(dropTrailingAnswerChatter(blocks)).toHaveLength(2);
  });

  it("keeps a long explanation after a quiz", () => {
    const blocks = [quiz(), theory(`${longText} ${longText} ${longText}`)];
    expect(dropTrailingAnswerChatter(blocks)).toHaveLength(2);
  });

  it("keeps trailing text that has code, or does nothing without an interactive block before", () => {
    expect(dropTrailingAnswerChatter([quiz(), theory("```python\nx = 1\n```")])).toHaveLength(2);
    expect(dropTrailingAnswerChatter([theory("a"), theory("b")])).toHaveLength(2);
  });
});

describe("stripTrailingMenuParagraph", () => {
  it("removes a closing 'what would you like' paragraph", () => {
    const [block] = stripTrailingMenuParagraph([theory(`${longText}\n\nWould you like to practice more?`)]);
    expect(block.kind === "theory" && block.markdown).toBe(longText);
  });

  it("removes trailing dividers", () => {
    const [block] = stripTrailingMenuParagraph([theory(`${longText}\n\n---`)]);
    expect(block.kind === "theory" && block.markdown).toBe(longText);
  });

  it("leaves a block that would become empty", () => {
    const blocks = [theory("Would you like to continue?")];
    expect(stripTrailingMenuParagraph(blocks)).toBe(blocks);
  });

  it("only looks at a theory block at the end", () => {
    const blocks = [theory("Would you like more?\n\nok"), quiz()];
    expect(stripTrailingMenuParagraph(blocks)).toBe(blocks);
  });
});

describe("moveDanglingHeadings", () => {
  it("moves a heading left at the end of a theory block onto the next quiz as its intro", () => {
    const result = moveDanglingHeadings([theory(`${longText}\n\n## Check yourself on loops`), quiz()]);
    expect(result[0].kind === "theory" && result[0].markdown).toBe(longText);
    expect(result[1]).toMatchObject({ kind: "quiz", intro: "## Check yourself on loops" });
  });

  it("drops a generic label such as Quiz without making it an intro", () => {
    const result = moveDanglingHeadings([theory(`${longText}\n\n## Quiz`), quiz()]);
    expect(result[0].kind === "theory" && result[0].markdown).toBe(longText);
    expect(result[1]).not.toHaveProperty("intro");
  });

  it("removes a trailing divider", () => {
    const result = moveDanglingHeadings([theory(`${longText}\n\n---`), quiz()]);
    expect(result[0].kind === "theory" && result[0].markdown).toBe(longText);
  });
});

describe("mergeLeadInLabels", () => {
  it("drops a block that is only a divider", () => {
    expect(mergeLeadInLabels([theory("---"), quiz()])).toEqual([quiz()]);
  });

  it("merges a short label right before a quiz into the quiz as its intro", () => {
    const result = mergeLeadInLabels([theory("Check your understanding:"), quiz()]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ kind: "quiz", intro: expect.stringContaining("Check your understanding") });
  });

  it("keeps real theory", () => {
    const result = mergeLeadInLabels([theory(longText), quiz()]);
    expect(result).toHaveLength(2);
  });
});

describe("dropDuplicateTaskText", () => {
  it("removes theory that only repeats the task of the exercise after it", () => {
    const task = "Write a program that prints the numbers from one to five, each on its own line.";
    const result = dropDuplicateTaskText([theory(`Task: ${task}`), exercise(task)]);
    expect(result.map((b) => b.kind)).toEqual(["exercise"]);
  });

  it("keeps theory that is not the task", () => {
    expect(dropDuplicateTaskText([theory(longText), exercise()])).toHaveLength(2);
  });
});
