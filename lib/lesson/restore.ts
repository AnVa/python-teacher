import { dropTrailingAnswerChatter, type LessonBlock, parseLessonBlocks } from "@/lib/lesson-blocks";

// A batch saved by an older parser can hold a quiz/exercise it failed to recognise, left inside a theory block as
// raw JSON. Such blocks are parsed again with the current parser; the student's position moves by however many
// blocks were added before it.
export function reparseSavedBlocks(saved: LessonBlock[], savedIndex: number): { blocks: LessonBlock[]; index: number; changed: boolean } {
  const reparsed = saved.map((b) => (b.kind === "theory" && /```(quiz|exercise)\b/.test(b.markdown) ? parseLessonBlocks(b.markdown) : [b]));
  const index = savedIndex + reparsed.slice(0, savedIndex).reduce((n, group) => n + group.length - 1, 0);
  const blocks = reparsed.flat();
  const changed = blocks.length !== saved.length || reparsed.some((g, i) => g[0] !== saved[i]);
  return { blocks, index, changed };
}

// Batches cached before `dropTrailingAnswerChatter` existed still hold the "now let's check your answers" screen
// after a quiz — cleaned on restore too. Skipped when the student is currently ON that screen: clamping it away
// would re-show the quiz unanswered, and a re-answer would count a second attempt.
export function cleanRestoredBlocks(verified: LessonBlock[], index: number): LessonBlock[] {
  const cleaned = dropTrailingAnswerChatter(verified);
  return index < cleaned.length ? cleaned : verified;
}
