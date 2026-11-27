// We ask the model (rule 1 of the system prompt) not to shorten theory for brevity, and instead cover a
// topic exhaustively, splitting it into sections with headings ("## ..."). In practice the model often
// nests sub-topics under "### ..." inside one shared "## ...", so we split on ANY level-2-3 heading —
// otherwise the whole detailed explanation collapses into one wall of text under a single "##" and the
// goal (many short screens instead of one long one) isn't achieved. Consecutive headings with no text
// between them (e.g. "## Section" immediately above "### Subsection") are merged into one screen —
// otherwise a bare heading with no body would become its own near-empty step. We don't split inside code
// blocks (``` ... ```), where "#" can be part of ordinary text/a comment.
export function splitTheoryIntoSections(markdown: string): string[] {
  const lines = markdown.split("\n");
  const sections: string[] = [];
  let current: string[] = [];
  let inFence = false;

  const isHeadingLine = (l: string) => /^#{1,6}\s+\S/.test(l);
  const hasBodyContent = (ls: string[]) => ls.some((l) => l.trim().length > 0 && !isHeadingLine(l));

  for (const line of lines) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const isSectionHeading = !inFence && /^#{2,3}\s+\S/.test(line);
    if (isSectionHeading && hasBodyContent(current)) {
      sections.push(current.join("\n").trim());
      current = [line];
    } else {
      current.push(line);
    }
  }
  if (current.some((l) => l.trim().length > 0)) sections.push(current.join("\n").trim());

  return sections.length > 0 ? mergeExplanationsBackward(mergeThinSections(sections)) : [markdown.trim()];
}

// A real reported case: "### Example" with a while-loop on one screen, then "### How does this example
// work?" — a walkthrough of that code (`count < 5`, `count += 1`) — on the NEXT screen, so the student had to
// read the explanation without the code in front of them. A code-free section that explicitly refers back
// to an example ("this example/code", "how it works", "breakdown"…, in the three teaching languages), right
// after a section that contains a code block, is merged BACKWARD into it — capped higher than the thin-
// section merge (code + its explanation are one unit), but still capped so it doesn't build a wall of text.
export const EXPLAINS_PREVIOUS_RE =
  /(этот пример|этот код|этом примере|этом коде|примере выше|код выше|как работает|разбор|пошагово|this example|this code|the code above|the example above|how (it|this) works|step by step|breakdown|walkthrough|este ejemplo|este código|el código anterior|cómo funciona|paso a paso)/i;

export const EXPLANATION_MERGE_MAX_CHARS = 2200;

export function mergeExplanationsBackward(sections: string[]): string[] {
  const result: string[] = [];
  for (const section of sections) {
    const prev = result[result.length - 1];
    const merged = prev !== undefined ? `${prev}\n\n${section}` : section;
    if (
      prev !== undefined &&
      /```/.test(prev) &&
      !/```/.test(section) &&
      EXPLAINS_PREVIOUS_RE.test(section) &&
      merged.length <= EXPLANATION_MERGE_MAX_CHARS
    ) {
      result[result.length - 1] = merged;
    } else {
      result.push(section);
    }
  }
  return result;
}

// Splitting on every "##"/"###" over-fragments in practice: the model often writes a one-sentence lead-in
// subsection ("### How the step works" + "The third argument `step` sets the interval:") followed by a
// separate "### Example: step = 2" subsection with the actual code — two screens and an extra "Next" click
// for what is really one idea (a real reported case). A "thin" section — little prose, no code block, or
// prose ending in a colon (it explicitly introduces what follows) — is merged FORWARD into the next one,
// as long as the merged screen stays reasonably short (THIN_MERGE_MAX_CHARS), so this never rebuilds the
// "one giant wall of text" the splitting exists to avoid.
export const THIN_SECTION_MAX_BODY_CHARS = 220;

export const THIN_MERGE_MAX_CHARS = 1400;

export function isThinSection(section: string): boolean {
  if (/```/.test(section)) return false;
  const body = section
    .split("\n")
    .filter((l) => l.trim().length > 0 && !/^#{1,6}\s+\S/.test(l))
    .join("\n")
    .trim();
  return body.length <= THIN_SECTION_MAX_BODY_CHARS || /:\s*$/.test(body);
}

export function mergeThinSections(sections: string[]): string[] {
  const result: string[] = [];
  let carry: string | null = null;
  for (const section of sections) {
    const merged: string = carry ? `${carry}\n\n${section}` : section;
    if (carry && merged.length > THIN_MERGE_MAX_CHARS) {
      // Too big together — keep the thin one on its own rather than build an oversized screen.
      result.push(carry);
      carry = isThinSection(section) ? section : null;
      if (!carry) result.push(section);
      continue;
    }
    if (isThinSection(section) && merged.length <= THIN_MERGE_MAX_CHARS) {
      carry = merged;
      continue;
    }
    result.push(merged);
    carry = null;
  }
  // A trailing thin section is kept as its own block, NOT attached backward: this text segment ends where a
  // ```quiz/```exercise fence begins, so a trailing thin section is almost always that fence's lead-in
  // ("Answer the questions below:") — mergeLeadInLabels() then moves it onto the quiz/exercise card itself.
  if (carry) result.push(carry);
  return result;
}
