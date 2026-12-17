import { outsideCodeLines } from "../utils/markdown";

// The reasoning stream salvaged above is NOT just the answer: it starts with the model's own English
// planning ("The student wants me to explain... I should first get the topic details...") and can contain
// more than one draft of the answer. Using it whole (the first version of the salvage did) showed that
// planning prose to the student and duplicated the lesson (a real case: 10045 chars, starting with "The
// student wants me to..."). Keep only the LAST draft: from the last occurrence of the first heading line (a
// redraft repeats it), or from the first quiz/exercise fence when there are no headings; then drop trailing
// planning paragraphs ("Let me double-check...").
const PLANNING_PARAGRAPH_RE =
  /^(let me|let's|i need|i should|i'll|i will|i think|i must|wait|ok(ay)?\b|now,? (i|let)|the student|hmm|actually|first,? i|so,? (i|the)|this (looks|is) (good|fine)|double-check)/i;

export function extractDraftFromReasoning(reasoning: string): string {
  const lines = reasoning.split("\n");
  // Headings are searched outside code only: a Python comment ("# Output") inside a draft is not a section heading.
  const headingIdx = outsideCodeLines(reasoning).findIndex((l) => /^#{1,3}\s+\S/.test(l));
  let start: number;
  if (headingIdx !== -1) {
    const firstHeading = lines[headingIdx].trim();
    start = headingIdx;
    for (let i = headingIdx + 1; i < lines.length; i++) if (lines[i].trim() === firstHeading) start = i;
  } else {
    start = lines.findIndex((l) => /^```(quiz|exercise)\s*$/.test(l.trim()));
    if (start === -1) return reasoning;
  }
  const paragraphs = lines
    .slice(start)
    .join("\n")
    .split(/\n\s*\n/);
  while (paragraphs.length > 1 && PLANNING_PARAGRAPH_RE.test(paragraphs[paragraphs.length - 1].trim())) paragraphs.pop();
  return paragraphs.join("\n\n").trim();
}

// A separate, real failure shape from the empty-reply one above: `content` is non-empty but clearly cut off
// mid-structure — observed live twice (facets "break"/"continue" on PY-BASIC-07, both under OLLAMA_THINK):
// the model's actual drafted continuation (a finished code example, "### What happened?", a closing
// quiz-offer line) only ever showed up in reasoning_content, while `content` itself just stopped partway —
// once on a dangling unclosed ``` fence, once on a bare "### Code Example" heading with nothing after it.
// Not empty, so the empty-reply salvage above never triggers, but just as broken a reply as an empty one
// would be. Both signals are purely structural (an odd ``` count, or ending on a bare heading line) and
// can't false-positive on a genuinely complete reply — nobody intentionally ends a well-formed lesson reply
// with an open code fence or a heading and nothing after it.
export function isLikelyTruncatedReply(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const fenceCount = (trimmed.match(/```/g) ?? []).length;
  if (fenceCount % 2 !== 0) return true;
  const lines = trimmed.split("\n");
  const lastLine = lines[lines.length - 1].trim();
  return /^#{1,3}\s+\S/.test(lastLine);
}
