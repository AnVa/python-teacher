import { SUBMIT_YOUR_CODE_RE } from "./lost-blocks";
import { isThinSection } from "./sections";
import type { LessonBlock } from "./types";

// The model sometimes still writes a short label right before ```quiz/```exercise ("Quiz:", "Exercise:")
// despite being asked not to (see the block rules of the system prompt) — such a label becomes its own near-empty
// step in the UI (looks like a "blank screen"). We only strip single-line, short labels ending in a colon
// — that pattern distinguishes a boilerplate label from a substantive (even if brief) intro, which doesn't
// end in a colon and must not be lost. If the intro and the label merged into one textBefore with no
// separator, they won't be caught by this rule — a deliberate tradeoff: better to show one extra line than
// to lose real text.
export const SHORT_LABEL_MAX_LENGTH = 60;

export const LABEL_PATTERN = /:\s*$/;

// A real observed variant of the same problem: instead of a colon-terminated label, the model writes a
// genuine markdown HEADING as the section label right before the fence — "## 🧪 Проверка понимания (Quiz)"
// immediately followed by a ```quiz fence, "## Финальная практика: комплексное решение" immediately
// followed by a ```exercise fence. splitTheoryIntoSections() correctly starts a new screen at that "## "
// heading (it's supposed to — that's how topic sections are normally divided), but since the fence right
// after it gets pulled out as its own quiz/exercise block, the heading is left completely alone with no
// body text, on its own near-empty screen — the exact same "blank screen" problem the colon-label check
// above exists for, just not caught by it (a heading doesn't end in a colon).
// An earlier version of this rule additionally required the heading to contain specific "Quiz"/"Exercise"-
// ish vocabulary, out of concern for silently dropping a genuinely substantive heading. Removed after
// a real case ("Финальная практика: комплексное решение" — a real, on-topic title with no
// quiz/exercise keyword in it at all) still showing up as its own dead-end screen: ANY heading-only block
// (no body text of its own) sitting directly in front of a quiz/exercise is empty real estate regardless of
// its exact wording — the interactive block right after it is the actual content, the heading was only ever
// separating it from what came before. The one real guard that remains is structural, not lexical: the
// block must be NOTHING but that single heading line (checked below) — a heading followed by even one line
// of real explanatory text is a different, legitimate block and is never touched by this rule.
export const HEADING_LINE_RE = /^#{1,6}\s+\S/;

// A real observed case: the model puts a bare "---" (a markdown horizontal rule, used as a plain visual
// divider between sections — e.g. between a ```quiz fence and a following "## Exercise" heading) as its
// own line of text between two fenced blocks. splitTheoryIntoSections() only splits on "## "/"### "
// headings, so this divider — sitting in the gap AFTER a quiz/exercise fence and BEFORE the next section's
// own heading — ends up as its OWN theory block containing literally nothing but "---": an empty-looking
// screen with just a thin line and a "Next" button, no visible content at all. Matches "---"/"***"/"___"
// (markdown's three horizontal-rule spellings, each needing 3+ of the same character) on their own line,
// with nothing else in the block but whitespace — a real divider mixed with actual prose is left alone.
export const HR_LINE_RE = /^[ \t]*([-*_])\1{2,}[ \t]*$/;

export function isContentFreeTheory(markdown: string): boolean {
  return markdown.split("\n").every((line) => line.trim() === "" || HR_LINE_RE.test(line));
}

// Renamed from "drop" to "merge": a heading/colon label immediately before a quiz/exercise used to be
// discarded outright (a real observed case: "Quiz:"/"Exercise:", or a full heading like "## Финальная
// практика: комплексное решение", left with no body text of its own once the fence right after it became
// its own block). The text shouldn't be lost, so it is moved onto the FOLLOWING
// quiz/exercise block's new `intro` field (see the LessonBlock type above) instead of being dropped, so it
// still reaches the student, just on the same screen as the interactive card instead of costing an extra
// "Next" click to view a screen with nothing else on it.
// A real reported case: after a quiz, the reply ended with a separate screen saying "Now let's check your
// answers! If everything is correct we'll move on" — but the quiz had ALREADY been graded instantly on the
// previous screen (the model writes as if it were a chat where the student replies with their answers). A
// short, code-free, heading-free theory block that is the LAST block of the reply and comes right after a
// quiz/exercise is almost always this kind of "waiting for your answers" filler, so it's dropped — the
// prompt (the block rules) also asks the model not to write it, but prompt compliance isn't guaranteed.
export const TRAILING_CHATTER_MAX_CHARS = 400;

// A real observed case (a Django facet reply) had this exact filler topped with its own heading —
// "## Ready to Practice?" followed by "Would you like to: 1. ... 2. ... 3. ... Let me know, and I'll guide
// you through the next step!" — the heading alone made the check below treat it as "substantive, don't
// drop" (the same heading exclusion that correctly protects a genuine recap/summary section), even though
// it's the identical dead-end filler the rule exists for: the stepper has no free-text reply box on this
// screen, so the student can't actually pick option 1/2/3 the way the text invites them to. A heading no
// longer protects a trailing block from being dropped when its body also matches this "offering a menu of
// next steps" pattern.
export const TRAILING_MENU_RE =
  /\b(would you like|let me know|ready to (practice|continue|move)|what would you like)\b|что (вы )?хотите|хотите (изучить|продолжить|перейти)|готовы (продолжить|перейти)|qué te gustaría|quieres (continuar|seguir|aprender)/i;

export function dropTrailingAnswerChatter(blocks: LessonBlock[]): LessonBlock[] {
  const last = blocks[blocks.length - 1];
  const prev = blocks[blocks.length - 2];
  if (!last || !prev || last.kind !== "theory" || (prev.kind !== "quiz" && prev.kind !== "exercise")) return blocks;
  const text = last.markdown
    .split("\n")
    .filter((l) => !HR_LINE_RE.test(l))
    .join("\n")
    .trim();
  if (/```/.test(text)) return blocks;
  // After an exercise nothing may follow (the block rules) — a long tail there was the model narrating its own check of the
  // task and closing the topic before the student had even started it (seen live, 586 chars). Only a quiz keeps
  // the length limit, since a short explanation after a quiz is harmless.
  if (prev.kind === "quiz" && text.length > TRAILING_CHATTER_MAX_CHARS) return blocks;
  if (/^#{1,6}\s/m.test(text) && !TRAILING_MENU_RE.test(text)) return blocks;
  return blocks.slice(0, -1);
}

// A separate, real case `dropTrailingAnswerChatter` above can't reach: a Django facet reply that never gave
// a quiz/exercise AT ALL ended in the same "Would you like to try an exercise? Or shall we move on?" dead
// end, but the model wrote it as the TAIL of its last real theory paragraph (separated only by a "---", no
// heading of its own) — so it's not a separate block for the function above to drop, it's merged into the
// SAME block as genuinely good content (a real settings.py summary table in the observed case). Dropping
// the whole block would lose that real content; this strips just the trailing menu paragraph(s) — and a
// bare "---" divider left dangling right before them — from the end of the last theory block's markdown,
// leaving the rest of the block untouched. Only ever touches the LAST block, and only ever pops paragraphs
// matching the same specific `TRAILING_MENU_RE` signal (never a generic "last paragraph is short" guess),
// so it can't eat a real closing paragraph that happens to be brief.
export function stripTrailingMenuParagraph(blocks: LessonBlock[]): LessonBlock[] {
  const last = blocks[blocks.length - 1];
  if (last?.kind !== "theory") return blocks;
  const paragraphs = last.markdown.split(/\n\s*\n/);
  let changed = false;
  while (paragraphs.length > 1) {
    const tail = paragraphs[paragraphs.length - 1].trim();
    if (HR_LINE_RE.test(tail)) {
      paragraphs.pop();
      changed = true;
      continue;
    }
    if (tail.length <= TRAILING_CHATTER_MAX_CHARS && !/```/.test(tail) && !/^#{1,6}\s/.test(tail) && TRAILING_MENU_RE.test(tail)) {
      paragraphs.pop();
      changed = true;
      continue;
    }
    break;
  }
  if (!changed) return blocks;
  const newMarkdown = paragraphs.join("\n\n").trim();
  if (!newMarkdown) return blocks; // would empty the block entirely — leave the original alone instead
  return [...blocks.slice(0, -1), { ...last, markdown: newMarkdown }];
}

// A lead-in that only names the block type ("## Quiz", "Практическое задание:") adds nothing above the card — and
// the model often writes it in English inside a Russian lesson (seen live). Dropped instead of shown as the intro.
const GENERIC_BLOCK_LABEL_RE =
  /^[#*\s]*(quiz|exercise|practice|practical (task|exercise)|your task|квиз|тест|викторина|задание|практическое задание|практика|упражнение|cuestionario|ejercicio|práctica)[\s*:.!]*$/i;

// The end of a theory block is often followed by the lead-in of the NEXT step, left on this screen: a divider ("---"), then a
// label such as "## Quiz", "**Quiz**" or a bare "Quiz" (seen live: a "Quiz" line under the examples with the quiz itself on the
// next screen). The model writes the whole reply as one document and the app splits it into steps, so the label stays behind.
// Trailing dividers are cut off, and so is a trailing label: a heading or a bold line (moved to the next quiz/exercise as its
// intro, unless it is just a generic name like "Quiz", which says nothing) or a bare generic name. A plain sentence is never
// taken for a label, and a block that is nothing but a label is left to mergeLeadInLabels.
const BOLD_LABEL_RE = /^(\*\*|__)(.{1,60}?)(\*\*|__):?$/;

export function moveDanglingHeadings(blocks: LessonBlock[]): LessonBlock[] {
  const result = [...blocks];
  const trimTail = (lines: string[]) => {
    while (lines.length > 0 && (lines[lines.length - 1].trim() === "" || HR_LINE_RE.test(lines[lines.length - 1]))) lines.pop();
  };
  for (let i = 0; i < result.length; i++) {
    const block = result[i];
    if (block.kind !== "theory") continue;
    const lines = block.markdown.trimEnd().split("\n");
    trimTail(lines);
    const last = (lines[lines.length - 1] ?? "").trim();
    const labelText = last
      .replace(BOLD_LABEL_RE, "$2")
      .replace(/^#{1,6}\s+/, "")
      .replace(/[:：]\s*$/, "")
      .trim();
    const isLabel = HEADING_LINE_RE.test(last) || BOLD_LABEL_RE.test(last) || GENERIC_BLOCK_LABEL_RE.test(last);
    // Needs real content above the label, otherwise it is a whole label-only block (handled by mergeLeadInLabels).
    const hasContentAbove = lines.slice(0, -1).some((l) => l.trim() !== "" && !HEADING_LINE_RE.test(l.trim()) && !HR_LINE_RE.test(l));
    if (isLabel && hasContentAbove) {
      lines.pop();
      trimTail(lines);
      const next = result[i + 1];
      if ((next?.kind === "quiz" || next?.kind === "exercise") && !next.intro && !GENERIC_BLOCK_LABEL_RE.test(labelText)) {
        result[i + 1] = { ...next, intro: HEADING_LINE_RE.test(last) ? last : labelText } as LessonBlock;
      }
    }
    result[i] = { ...block, markdown: lines.join("\n") };
  }
  return result;
}

export function mergeLeadInLabels(blocks: LessonBlock[]): LessonBlock[] {
  const result: LessonBlock[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (block.kind !== "theory") {
      result.push(block);
      continue;
    }
    if (isContentFreeTheory(block.markdown)) continue; // a bare "---" divider etc. — never carries real content
    const next = blocks[i + 1];
    const isSingleShortLine = !block.markdown.includes("\n") && block.markdown.length <= SHORT_LABEL_MAX_LENGTH;
    const trimmed = block.markdown.trim();
    // Also a "thin" lead-in (no code, short prose or prose ending in a colon — see isThinSection), e.g.
    // "## Check your understanding / Answer the questions below:" right before a quiz: a real reported case
    // of an extra screen whose only purpose is to introduce the quiz on the next one.
    const isLabel =
      (isSingleShortLine && (LABEL_PATTERN.test(block.markdown) || HEADING_LINE_RE.test(trimmed))) ||
      (isThinSection(trimmed) && (trimmed.match(/^#{1,6}\s/gm) ?? []).length <= 1);
    if (isLabel && next && (next.kind === "quiz" || next.kind === "exercise")) {
      if (!GENERIC_BLOCK_LABEL_RE.test(trimmed)) blocks[i + 1] = { ...next, intro: trimmed } as LessonBlock;
      continue; // merged onto the next block — don't also keep it as its own step
    }
    result.push(block);
  }
  return result;
}

// A theory screen that only announces the coming task ("Your turn: create a list of 0, "hello", [], None, 1 and…")
// repeats the exercise's own instructions, as a separate step before it — sometimes with a quiz in between (seen
// live). Such a block (asks the student to write code, has no code of its own, and at least 40% of its words appear
// in a later exercise of the same batch) is dropped: the exercise card already says all of it, next to the editor.
// Compared by stem (first 5 letters): Russian endings ("элементов"/"элементами") would otherwise count as different words.
const words = (text: string) => new Set((text.toLowerCase().match(/[a-zа-яё0-9_]{4,}/gi) ?? []).map((w) => w.toLowerCase().slice(0, 5)));

export function dropDuplicateTaskText(blocks: LessonBlock[]): LessonBlock[] {
  const kept = blocks.filter((block, i) => {
    if (block.kind !== "theory" || /```/.test(block.markdown) || !SUBMIT_YOUR_CODE_RE.test(block.markdown)) return true;
    const own = words(block.markdown);
    if (own.size === 0) return true;
    return !blocks.slice(i + 1).some((later) => {
      if (later.kind !== "exercise") return false;
      const target = words(later.spec.instructions);
      const shared = [...own].filter((w) => target.has(w)).length;
      // 0.4, not 0.5: a real duplicate measured 0.48 — the announcement adds its own filler ("now", "your turn").
      return shared / own.size >= 0.4;
    });
  });
  return kept;
}
