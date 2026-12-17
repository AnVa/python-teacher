import { describe, expect, it } from "vitest";
import type { LessonBlock } from "@/lib/lesson-blocks";
import { cleanRestoredBlocks, reparseSavedBlocks } from "./restore";

const longTheory =
  "A loop repeats actions for every item of a collection. The loop variable holds the current item on each pass, and the indented block " +
  "under the loop line runs once per item until the collection is exhausted, so nothing has to be counted by hand.\n\n" +
  "```python\nfor n in [1, 2]:\n    print(n)\n```\n\nThe loop prints each number on its own line.";
const quizFence = '```quiz\n{"question": "q", "options": ["a", "b"], "correctIndex": 0}\n```';
const theory = (markdown: string): LessonBlock => ({ kind: "theory", markdown });
const quiz = (): LessonBlock => ({ kind: "quiz", questions: [{ question: "q", options: ["a", "b"], correctIndex: 0 }] });

describe("reparseSavedBlocks", () => {
  it("leaves blocks without a hidden quiz or exercise alone", () => {
    const saved = [theory(longTheory), quiz()];
    const result = reparseSavedBlocks(saved, 1);
    expect(result).toMatchObject({ index: 1, changed: false });
    expect(result.blocks).toEqual(saved);
  });

  it("splits a theory block that still holds a quiz fence and moves the position along", () => {
    const saved = [theory(`${longTheory}\n\n${quizFence}`), theory("second step text")];
    const result = reparseSavedBlocks(saved, 1);
    expect(result.changed).toBe(true);
    expect(result.blocks.map((b) => b.kind)).toEqual(["theory", "quiz", "theory"]);
    expect(result.index).toBe(2);
  });

  it("does not move a position that is before the split block", () => {
    const saved = [theory("first step text"), theory(`${longTheory}\n\n${quizFence}`)];
    expect(reparseSavedBlocks(saved, 0).index).toBe(0);
  });
});

describe("cleanRestoredBlocks", () => {
  it("drops closing chatter after the last quiz when the position still exists", () => {
    const blocks = [theory(longTheory), quiz(), theory("Great job, let me know if you want more!")];
    expect(cleanRestoredBlocks(blocks, 1)).toHaveLength(2);
  });

  it("keeps the blocks when cleaning would remove the one the student is on", () => {
    const blocks = [theory(longTheory), quiz(), theory("Great job, let me know if you want more!")];
    expect(cleanRestoredBlocks(blocks, 2)).toBe(blocks);
  });
});
