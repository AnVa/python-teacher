import { parseLessonBlocks } from "./parse";
import type { LessonBlock } from "./types";

// While a reply is still being written: the first step, once it is certainly complete — so the student can start reading
// it while the model writes the rest. Only a finished step is ever shown (a half-written one with a spinner under it
// looked unfinished and was rejected).
//
// The partial text is parsed like a full reply. A block is complete once the parser has started the NEXT one: a section
// ends at the next heading, a quiz/exercise at its fence. Block 0 must be theory, and at least one more block must follow
// it — otherwise it may still be growing, or still be merged with what comes next (a thin section is merged forward). The
// final parse of the whole reply can still differ a little (an explanation that refers back to the example is merged into
// it); the page then replaces the preview, which only ever extends or refines it.
//
// `lastTriedLength` lets the caller skip re-parsing on every chunk: a new attempt is made only after the text has grown.
export function previewFirstStep(partialText: string): LessonBlock | null {
  // The theory is complete as soon as the quiz/exercise fence OPENS after it — no need to wait for that block to be
  // fully written (a quiz or exercise adds many seconds). Everything before the fence is parsed on its own; it is the
  // same text the final parse will see in front of that fence, so its first block is the one the final reply starts with.
  const fence = partialText.search(/\n```(?:quiz|exercise)\b/);
  const blocks = parseLessonBlocks(fence >= 0 ? partialText.slice(0, fence) : partialText);
  const first = blocks[0];
  if (!first || first.kind !== "theory" || (fence < 0 && blocks.length < 2)) return null;
  // Nothing worth showing yet (a lone heading, a one-line lead-in).
  if (first.markdown.replace(/^#{1,6}\s.*$/gm, "").trim().length < 80) return null;
  return first;
}
