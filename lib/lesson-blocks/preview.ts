import { parseLessonBlocks } from "./parse";

// While a reply is still being written: the theory of the first screen, paragraph by paragraph, so the student reads along instead of looking at
// an empty page. Only whole paragraphs, lists and code blocks are shown, never half a sentence or an open code block.
//
// The partial text is parsed like a full reply, so it is cleaned in the same way. The final parse can still differ a little (an explanation
// that refers back to the example is merged into it); the page then replaces the preview.

// Nothing worth showing yet: a lone heading or a one-line lead-in.
const MIN_TEXT_LENGTH = 80;
const FENCE_RE = /^\s*```(\w*)/;

// The text up to the last finished paragraph or code block. It stops for good where a quiz or an exercise opens: that is another screen.
export function finishedParagraphs(partialText: string): string {
  let end = 0;
  let position = 0;
  let inCode = false;
  // The last line may still be growing, so only lines with a line break after them count.
  for (const line of partialText.split("\n").slice(0, -1)) {
    const fence = FENCE_RE.exec(line);
    if (fence && !inCode && /^(quiz|exercise)$/.test(fence[1])) return partialText.slice(0, position);
    position += line.length + 1;
    if (fence) inCode = !inCode;
    if (!inCode && (fence || !line.trim())) end = position;
  }
  return partialText.slice(0, end);
}

// The markdown of the first screen as far as it is written, or null when there is nothing to show (or the reply does not start with theory).
export function previewFirstStep(finishedText: string): string | null {
  const first = parseLessonBlocks(finishedText)[0];
  if (first?.kind !== "theory") return null;
  return first.markdown.replace(/^#{1,6}\s.*$/gm, "").trim().length < MIN_TEXT_LENGTH ? null : first.markdown;
}

// A listener for the growing reply: calls `show` each time the first screen got longer. The text is parsed only when a paragraph was finished, not on
// every chunk, and what is on screen never gets shorter.
export function followFirstStep(show: (markdown: string) => void): (accumulated: string) => void {
  let parsedLength = 0;
  let shownLength = 0;
  return (accumulated) => {
    const finished = finishedParagraphs(accumulated);
    if (finished.length <= parsedLength) return;
    parsedLength = finished.length;
    const markdown = previewFirstStep(finished);
    if (markdown === null || markdown.length <= shownLength) return;
    shownLength = markdown.length;
    show(markdown);
  };
}
