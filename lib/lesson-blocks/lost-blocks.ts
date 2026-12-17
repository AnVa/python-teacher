import { stripSolutionFromStarter } from "./exercise-spec";
import { FENCE_OPENER_RE, findBalancedJsonObjectSpan, normalizeSingleQuotedJsonStrings } from "./json-repair";
import { LETTERED_OPTION_LINE_RE, normalizeQuizPayload } from "./quiz-spec";
import type { LessonBlock } from "./types";

// The model sometimes ignores the block rules of the system prompt entirely and writes a practical task as plain
// markdown (a "### Exercise"/"### Practical task" heading, a description, a code example) instead of
// wrapping it in a ```exercise fence — confirmed reproducing live, in both English and Russian sessions,
// even after strengthening the prompt's wording. Unlike the JSON-repair functions above, there's no JSON
// here to repair — this is genuinely freeform prose. Detected instead by a content heuristic: a fenced code
// example together with an explicit "now you write/send your own code" call to action is something real
// theory essentially never contains, so a theory block matching both is promoted to an exercise (using the
// whole block as `instructions`, with the default empty starterCode) — restoring the "Check"/"Suggest a
// solution" buttons and attempt tracking that a plain theory screen doesn't have. Covers the three
// supported teaching languages (English/Spanish/Russian, see lib/i18n.ts); the phrase list isn't
// gated by the profile's language, since a reply can quote English terms even in a non-English session.
export const CODE_FENCE_RE = /```(?:python)?\n[\s\S]*?```/;

// Verb forms vary with the formal/informal "you" (напишите vs напиши) and the exact ask varies a lot
// (write the code / run it and report the result / tell me what you got) — a first version of this list
// only covered the formal "напишите код" phrasing and missed a real case phrased as "Напиши этот код ... и
// запусти его" / "Напиши мне результат ...". Written as loose stems rather than full phrases so both verb
// forms and small wording variations match.
export const SUBMIT_YOUR_CODE_RE = new RegExp(
  [
    "write your (?:own )?code",
    "your turn",
    "try it yourself",
    "submit your (?:code|solution)",
    "tell me (?:the|your) result",
    "once you(?:'| a)re done,? (?:paste|send|write)",
    "when you(?:'| a)re ready,? (?:paste|send|write)",
    // "Send me the code" has several near-synonymous verbs in Russian (напиши/пришли/отправь/скажи), each
    // with formal/informal endings — a real case used "отправьте", not covered by the previously narrower
    // per-verb list, and missed entirely. Consolidated into one verb alternation so a new synonym doesn't
    // need its own separate line every time one shows up in production.
    "(?:напиши|пришли|отправь|скажи)(?:те)? (?:мне )?(?:свой |этот )?(?:код|результат|ответ)",
    "(?:твоя|ваша) очередь",
    // "Write a program that…" under a "Practical task" heading, no code block (seen live) — a task, not theory.
    "напиши(?:те)? (?:программу|функцию|скрипт)",
    "write a (?:program|function|script)",
    "escribe (?:un programa|una función)",
    "попробуй(?:те)? (?:написать|выполнить|сделать)",
    "как только (?:ты|вы) (?:пришлешь|пришлете|ответишь|ответите|отправишь|отправите)",
    "запусти(?:те)? (?:его|этот код)",
    "escribe tu (?:propio )?c[oó]digo",
    "tu turno",
    "int[eé]ntalo t[uú] mismo",
    "env[ií]a tu c[oó]digo",
  ].join("|"),
  "i"
);

// An explicit exercise/task label is the other reliable signal — real theory sections essentially never
// carry one of these headings/bold labels, regardless of how the "now do it" sentence is phrased.
export const TASK_LABEL_RE = new RegExp(
  [
    "exercise",
    "your task",
    "practical task",
    "практическое задание",
    "(?:твоя|ваша) задача",
    "задача для (?:тебя|вас)",
    "упражнение\\s*№?\\d*",
    "ejercicio",
    "tu tarea",
    "tarea pr[aá]ctica",
  ].join("|"),
  "i"
);

// A narrower, heading-scoped companion to TASK_LABEL_RE: bare "задание"/"task" (without "практическое"/
// "your") are common enough words that matching them ANYWHERE in the text would false-positive on theory
// that merely mentions a task in passing — but a live reproduction had exactly this word, with no other
// signal, as the section's OWN heading ("### Задание: «Испытание переменных»") for a genuine lost exercise
// (code + "run it and tell me" — just not matching any cataloged submit phrase). Restricting the match to
// a line that STARTS with a heading marker or bold text keeps the common-word risk low: normal prose
// mentioning "the task at hand" mid-paragraph doesn't open a line that way.
// No trailing \b: JavaScript's \b only recognizes ASCII [A-Za-z0-9_] as "word" characters, so it silently
// fails to match right after a Cyrillic letter (a real bug caught here — "Задание" followed by ":" tested
// false, since JS doesn't see either side of that boundary as \w without the /u flag's Unicode handling).
export const TASK_HEADING_RE = /^(?:#{1,6}\s*|\*\*)(?:задани[ея]|упражнение|task|exercise|ejercicio|tarea)/im;

export function looksLikeLostExercise(markdown: string): boolean {
  const hasCode = CODE_FENCE_RE.test(markdown);
  const hasSubmitPhrase = SUBMIT_YOUR_CODE_RE.test(markdown);
  const hasTaskLabel = TASK_LABEL_RE.test(markdown) || TASK_HEADING_RE.test(markdown);
  // A code example used to be required unconditionally, on the theory that it's the strongest signal this
  // is really an exercise and not theory idly discussing what an exercise is. A real observed case broke
  // that assumption: a task asking the student to write code from scratch (no starter/example snippet at
  // all — "create a variable X, print a message") with an explicit "### Practical task" heading and
  // "Ваша очередь: напишите код" call to action, but literally no ```python fence anywhere in the block.
  // Requiring code unconditionally meant this — a textbook example of exactly what this heuristic exists
  // to catch — was missed entirely. Now: a code example is sufficient together with EITHER signal (as
  // before), but a task label AND a submit phrase together are enough on their own without code, since
  // that combination is not something real theory realistically produces by accident.
  if (hasCode) return hasSubmitPhrase || hasTaskLabel;
  return hasSubmitPhrase && hasTaskLabel;
}

// A real observed gap: splitTheoryIntoSections() splits on every "## "/"### " heading, and a model reply
// sometimes puts the exercise's own task description under "## Practical Exercise" (a clear task heading,
// but with no code example and no "submit your code" phrasing of its own) and the "now send it to me" call
// to action under a SEPARATE following heading like "### Ready? Try it out!" (which has the submit phrase
// but no task label). Neither section alone satisfies looksLikeLostExercise, so both fell through as inert
// theory even though together they're an unambiguous lost exercise. Only merges forward from a block whose
// OWN heading already matches a task label (not just "has code", which a quiz section can have too, e.g. a
// "what does this print?" question) — this keeps the quiz-shaped block right before it from being swept
// into the merge, since a quiz's own heading doesn't match TASK_LABEL_RE/TASK_HEADING_RE.
export function tryMergeForwardLostExercise(blocks: LessonBlock[], i: number): { endIndex: number; markdown: string } | null {
  const start = blocks[i];
  if (start.kind !== "theory") return null;
  if (looksLikeLostExercise(start.markdown)) return null; // already sufficient alone
  if (!TASK_LABEL_RE.test(start.markdown) && !TASK_HEADING_RE.test(start.markdown)) return null;

  const next = blocks[i + 1];
  if (next?.kind !== "theory") return null;
  const merged = start.markdown + "\n\n" + next.markdown;
  return looksLikeLostExercise(merged) ? { endIndex: i + 1, markdown: merged } : null;
}

// A real observed side effect of promoting a lost exercise: the model sometimes writes what was clearly
// meant to be starterCode (a scaffold with just a hint comment, e.g. "# Напиши свой код здесь") as a plain
// ```python example INSIDE the prose instructions, rather than in a separate starterCode field — because
// there IS no such field here, the recovered exercise ends up with both this scaffold rendered as its own
// (redundant, confusingly separate) runnable example AND the generic starterCode placeholder in the real
// answer editor below it. Detected conservatively: a fenced python block whose every non-empty line is a
// comment (no actual code) is clearly a scaffold, not a worked example the student is meant to read — real
// examples always have at least one real statement. If found, it's pulled out as starterCode and removed
// from the instructions text instead of being shown twice.
export const SCAFFOLD_ONLY_COMMENTS_RE = /^\s*#.*$/;

export function extractScaffoldStarterCode(markdown: string): { instructions: string; starterCode: string } | null {
  const match = /```python\n([\s\S]*?)```/.exec(markdown);
  if (!match) return null;
  const code = match[1];
  const lines = code.split("\n").filter((l) => l.trim().length > 0);
  if (lines.length === 0 || !lines.every((l) => SCAFFOLD_ONLY_COMMENTS_RE.test(l))) return null;

  const instructions = (markdown.slice(0, match.index) + markdown.slice(match.index + match[0].length)).replace(/\n{3,}/g, "\n\n").trim();
  return { instructions, starterCode: code };
}

export function toExerciseBlock(markdown: string): LessonBlock {
  const scaffold = extractScaffoldStarterCode(markdown);
  if (scaffold) return { kind: "exercise", spec: { instructions: scaffold.instructions, starterCode: scaffold.starterCode } };
  // A lost task's code block goes into the editor, not the (read-only) instructions: shown there, the student was
  // asked to write code they could not edit (seen live). A worked solution is then cut down to its comments and
  // data lines, so the answer isn't handed over either.
  const fence = /```(?:python|py)?\n([\s\S]*?)```/.exec(markdown);
  if (fence) {
    const code = fence[1];
    const instructions = (markdown.slice(0, fence.index) + markdown.slice(fence.index + fence[0].length)).replace(/\n{3,}/g, "\n\n").trim();
    return { kind: "exercise", spec: { instructions, starterCode: stripSolutionFromStarter(code) ?? code } };
  }
  return { kind: "exercise", spec: { instructions: markdown } };
}

// "Task 1 … Task 2 … Task 3" written as one lost exercise became a single card with one editor and one Check for
// all of them (seen live). Each numbered task becomes its own exercise; text before the first task (a heading,
// an intro) stays with the first one.
const NUMBERED_TASK_RE = /^\s*(?:#{1,6}\s*)?\*{0,2}(?:Задание|Задача|Task|Exercise|Ejercicio|Tarea)\s*\d+/im;

export function splitNumberedTasks(markdown: string): string[] {
  const lines = markdown.split("\n");
  const starts = lines.map((l, i) => (NUMBERED_TASK_RE.test(l) ? i : -1)).filter((i) => i >= 0);
  if (starts.length < 2) return [markdown];
  return starts.map((start, k) => {
    const from = k === 0 ? 0 : start;
    const to = k + 1 < starts.length ? starts[k + 1] : lines.length;
    return lines.slice(from, to).join("\n").trim();
  });
}

// A lettered-prose quiz ("Question 1 … A) … B) …") written in the same section as a lost exercise was swallowed
// into the exercise card (seen live). Its part — from the question line (and any code shown with it) through the
// options — is split off as theory, which the lettered-quiz recovery then turns into a real quiz.
export function splitOffLetteredQuiz(markdown: string): { rest: string; quiz: string } | null {
  const lines = markdown.split("\n");
  const first = lines.findIndex((l) => LETTERED_OPTION_LINE_RE.test(l.trim()));
  if (first < 0) return null;
  let start = first - 1;
  while (start >= 0 && !lines[start].trim()) start--;
  if (start >= 0 && /^\s*```\s*$/.test(lines[start])) {
    start--;
    while (start >= 0 && !/^\s*```/.test(lines[start])) start--;
    start--;
    while (start >= 0 && !lines[start].trim()) start--;
  }
  while (start > 0 && lines[start - 1].trim()) start--;
  if (start < 0) return null;
  const quiz = lines.slice(start).join("\n").trim();
  const rest = lines.slice(0, start).join("\n").trim();
  return rest ? { rest, quiz } : null;
}

export function promoteLostExercises(blocks: LessonBlock[]): LessonBlock[] {
  const result: LessonBlock[] = [];
  let i = 0;
  while (i < blocks.length) {
    const block = blocks[i];
    // A theory block followed by a REAL exercise isn't a lost exercise: its "now try it yourself" line just
    // introduces that exercise (a real case: the facet's own example + "Write the code for the next exercise",
    // then the ```exercise — promoting the theory turned the whole explanation into a fake second exercise).
    const nextIsExercise = blocks[i + 1]?.kind === "exercise";
    if (block.kind === "theory" && !nextIsExercise && looksLikeLostExercise(block.markdown)) {
      const split = splitOffLetteredQuiz(block.markdown);
      // The quiz part first: a check of the theory comes before the practice (the order the system prompt asks for).
      if (split) result.push({ kind: "theory", markdown: split.quiz });
      for (const task of splitNumberedTasks(split ? split.rest : block.markdown)) result.push(toExerciseBlock(task));
      i++;
      continue;
    }
    const merged = nextIsExercise ? null : tryMergeForwardLostExercise(blocks, i);
    if (merged) {
      result.push(toExerciseBlock(merged.markdown));
      i = merged.endIndex + 1;
      continue;
    }
    result.push(block);
    i++;
  }
  return result;
}

export function extractLostQuizBlocks(markdown: string): LessonBlock[] {
  const blocks: LessonBlock[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  FENCE_OPENER_RE.lastIndex = 0;
  // biome-ignore lint/suspicious/noAssignInExpressions: the standard RegExp.exec loop; the body also moves lastIndex by hand
  while ((match = FENCE_OPENER_RE.exec(markdown))) {
    const lang = match[1];
    if (lang === "quiz" || lang === "exercise") continue; // already handled by the main parse loop
    const afterOpener = match.index + match[0].length;
    const span = findBalancedJsonObjectSpan(markdown, afterOpener);
    // Only whitespace may separate the fence opener from the JSON object — otherwise this isn't really a
    // JSON-in-a-fence case (e.g. a genuine ```python example that happens to contain a `{` further down).
    if (!span || markdown.slice(afterOpener, span.start).trim().length > 0) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(normalizeSingleQuotedJsonStrings(markdown.slice(span.start, span.end)));
    } catch {
      continue;
    }
    const questions = normalizeQuizPayload(parsed);
    if (!questions) continue;

    const textBefore = markdown.slice(lastIndex, match.index).trim();
    if (textBefore) blocks.push({ kind: "theory", markdown: textBefore });
    // Same merging behavior as the main loop's real ```quiz fences: several consecutive recovered quiz
    // fences with no text between them (a real case: the model splitting one quiz into several separate
    // ```json fences instead of one array) become a single quiz block with all the questions.
    const prevBlock = blocks[blocks.length - 1];
    if (!textBefore && prevBlock?.kind === "quiz") {
      prevBlock.questions.push(...questions);
    } else {
      blocks.push({ kind: "quiz", questions });
    }

    // Skip past the closing ``` right after the JSON object, if present, so it isn't echoed as leftover text.
    let afterJson = span.end;
    const closing = /^\s*```/.exec(markdown.slice(afterJson));
    if (closing) afterJson += closing[0].length;
    lastIndex = afterJson;
    FENCE_OPENER_RE.lastIndex = lastIndex;
  }
  if (blocks.length === 0) return [{ kind: "theory", markdown }];
  const rest = markdown.slice(lastIndex).trim();
  if (rest) blocks.push({ kind: "theory", markdown: rest });
  return blocks;
}

export function promoteLostInteractiveBlocks(blocks: LessonBlock[]): LessonBlock[] {
  const withQuizzesExtracted = blocks.flatMap((block) => (block.kind === "theory" ? extractLostQuizBlocks(block.markdown) : [block]));
  return promoteLostExercises(withQuizzesExtracted);
}
