import { findBalancedJsonObjectSpan, normalizeSingleQuotedJsonStrings, trimObjectKeys } from "./json-repair";
import type { QuizQuestionSpec } from "./types";

// Was previously just "question is a string, options is an array" — loose enough that a quiz JSON
// truncated by the leak-repair helpers below (e.g. cut off right after `"options": [`, before any option
// was written) still passed: a QuizQuestionSpec with zero options. That's a real observed case in
// production — a quiz card renders with a border and (if the question text survived) a question, but no
// answer choices to select at all, and Array.prototype.every() on the empty options list makes
// QuizBlock's "all answered" check vacuously true, so the Check button doesn't even stay disabled the way
// you'd expect for an unanswerable question. Now requires at least 2 real (non-empty) options, a non-empty
// question, and a correct answer actually specified for the question's type — anything failing this falls
// back to the existing "malformed quiz JSON" path (shown as raw text) instead of reaching the UI as an
// unusable stub.
// Removes blank options ("" / whitespace-only — a real observed model slip, rendered as an empty answer
// button) IN PLACE, remapping correctIndex/correctIndexes to the shifted positions. Returns false if a
// declared correct answer was itself blank (nothing sensible to remap to — the question is invalid). Called
// from both quiz validators so every parse path (stepper, inline chat quiz) gets it.
export function dropBlankQuizOptions(value: unknown): boolean {
  if (!value || typeof value !== "object") return true;
  const v = value as Record<string, unknown>;
  if (!Array.isArray(v.options)) return true;
  const options = v.options as unknown[];
  const isBlank = (o: unknown) => typeof o === "string" && o.trim().length === 0;
  // A blank option marked CORRECT is the empty string itself (a quiz on falsy values: 0, "", None — seen live),
  // not a rendering glitch: it is shown as the literal "" instead of invalidating the question.
  const correct = new Set<number>([
    ...(typeof v.correctIndex === "number" ? [v.correctIndex] : []),
    ...(Array.isArray(v.correctIndexes) ? (v.correctIndexes as unknown[]).filter((i): i is number => typeof i === "number") : []),
  ]);
  options.forEach((o, i) => {
    if (isBlank(o) && correct.has(i)) options[i] = '""';
  });
  if (!options.some(isBlank)) return true;
  const newIndex = new Map<number, number>();
  const kept: unknown[] = [];
  options.forEach((o, i) => {
    if (isBlank(o)) return;
    newIndex.set(i, kept.length);
    kept.push(o);
  });
  if (typeof v.correctIndex === "number") {
    const mapped = newIndex.get(v.correctIndex);
    if (mapped === undefined) return false;
    v.correctIndex = mapped;
  }
  if (Array.isArray(v.correctIndexes)) {
    const mapped = (v.correctIndexes as unknown[]).map((i) => (typeof i === "number" ? newIndex.get(i) : undefined));
    if (mapped.some((i) => i === undefined)) return false;
    v.correctIndexes = mapped;
  }
  v.options = kept;
  return true;
}

export function isQuizQuestionSpec(value: unknown): value is QuizQuestionSpec {
  if (!value || typeof value !== "object") return false;
  trimObjectKeys(value);
  if (!dropBlankQuizOptions(value)) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.question !== "string" || v.question.trim().length === 0) return false;
  if (!Array.isArray(v.options) || v.options.length < 2) return false;
  if (!v.options.every((o) => typeof o === "string" && o.length > 0)) return false;
  // Several correct answers given without "type": "multiple" (seen live) — that's what they mean.
  if (v.type === undefined && typeof v.correctIndex !== "number" && Array.isArray(v.correctIndexes)) v.type = "multiple";
  if (v.type === "multiple") {
    return Array.isArray(v.correctIndexes) && v.correctIndexes.length > 0;
  }
  return typeof v.correctIndex === "number";
}

// Detects the recurring "lettered quiz written as plain prose" failure (see docs/DECISIONS.md — a model reply
// asking "what type will x have?" followed by "A) ... B) ... C) ... D) ..." instead of a real ```quiz
// fence). Unlike the JSON-recovery heuristics elsewhere in this file, there's no JSON here to repair —
// this only DETECTS the shape; the actual repair (lib/langchain/quiz-recovery.ts) needs a real model call,
// since the correct answer isn't marked anywhere in the text and has to be figured out. Requires at least
// 2 lines that look like a lettered option (English A-D or Cyrillic А-Г, "A)"/"A." style, optionally
// bulleted) AND a "?" somewhere in the block — the question-mark requirement is what keeps this from
// false-firing on an ordinary lettered/bulleted list that isn't a quiz at all (e.g. numbered instructions).
export const LETTERED_OPTION_LINE_RE = /^[-*]?\s*[A-DА-Г][).]\s+\S/;

export function looksLikeLetteredQuiz(markdown: string): boolean {
  if (!markdown.includes("?")) return false;
  const optionLines = markdown.split("\n").filter((l) => LETTERED_OPTION_LINE_RE.test(l.trim()));
  return optionLines.length >= 2;
}

// A real observed case (with OLLAMA_THINK enabled, though nothing here is thinking-specific): instead of
// one ```quiz fence per question (the documented format — see the top of this file — which the main loop
// above already merges consecutive instances of into one quiz block), the model wrote FOUR question
// objects back to back, separated only by blank lines, inside a SINGLE ```quiz fence. parseBlockJson above
// only ever recovers the first top-level `{...}` object (that's its whole point for the leaked-tool-call-
// tag case, where a "second object" is actually just trailing garbage to discard) — so this silently kept
// question 1 and dropped questions 2-4 with no error at all, the student just saw a 1-question quiz where
// the model had written 4. Uses the same findBalancedJsonObjectSpan() technique as
// extractLostQuizBlocks() below (defined further down in this file — hoisted, so it's fine to call here)
// to walk the body and collect EVERY top-level object in it, not just the first. All-or-nothing, the same
// policy normalizeQuizPayload() below already uses for a structurally-different variant of "more than one
// question packed together": if any object fails to parse or fails isQuizQuestionSpec, return null and let
// the caller fall back to the single-object path (and ultimately to raw text) rather than show a partial,
// silently-incomplete quiz.
export function parseMultipleQuizQuestions(body: string): QuizQuestionSpec[] | null {
  const normalized = normalizeSingleQuotedJsonStrings(body);
  const objects: string[] = [];
  let index = 0;
  while (true) {
    const span = findBalancedJsonObjectSpan(normalized, index);
    if (!span) break;
    objects.push(normalized.slice(span.start, span.end));
    index = span.end;
  }
  if (objects.length < 2) return null; // 0 or 1 — let the normal single-object path handle it

  const questions: QuizQuestionSpec[] = [];
  for (const raw of objects) {
    let obj: unknown;
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!isQuizQuestionSpec(obj)) return null;
    questions.push(obj);
  }
  return questions;
}

// A different flavor of the same non-compliance, confirmed live: instead of a ```quiz fence per question,
// the model sometimes writes a whole quiz as one JSON payload inside an arbitrarily-tagged fence (a real
// case: ```json with {"quiz": [...]}, and "correctOptionIndex" instead of "correctIndex") — structurally a
// real, well-formed quiz, just not in the exact shape the block rules asks for. Rather than lose it as unreadable
// raw JSON dumped in front of the student, this recognizes the common wrapper/field-name variants a model
// might reasonably use and normalizes them into real QuizQuestionSpec objects, reusing the same
// isQuizQuestionSpec validation every other quiz path already goes through — so a normalized "quiz" is held
// to exactly the same bar (real question, >=2 real options, an actual correct answer) as one parsed the
// intended way. All-or-nothing per payload: if even one item in the array fails to normalize, the whole
// payload is left alone (better to show the raw text than a quiz missing one of its questions).
export function normalizeQuizQuestion(item: unknown): QuizQuestionSpec | null {
  if (!item || typeof item !== "object") return null;
  const v = item as Record<string, unknown>;
  if (typeof v.question !== "string" || !Array.isArray(v.options)) return null;
  const explanation = typeof v.explanation === "string" ? v.explanation : undefined;
  const code = typeof v.code === "string" ? stripCodeLabel(v.code) : undefined;

  const multipleIndexes = v.correctIndexes ?? v.correctOptionIndexes ?? v.answerIndexes ?? v.correctAnswerIndexes;
  if (Array.isArray(multipleIndexes)) {
    const candidate: QuizQuestionSpec = {
      type: "multiple",
      question: v.question,
      options: v.options as string[],
      correctIndexes: multipleIndexes as number[],
      explanation,
      code,
    };
    return isQuizQuestionSpec(candidate) ? candidate : null;
  }

  const singleIndex =
    v.correctIndex ??
    v.correctOptionIndex ??
    v.answerIndex ??
    v.correctAnswerIndex ??
    (typeof v.correct === "number" ? v.correct : undefined);
  const candidate: QuizQuestionSpec = {
    question: v.question,
    options: v.options as string[],
    correctIndex: singleIndex as number,
    explanation,
    code,
  };
  return isQuizQuestionSpec(candidate) ? candidate : null;
}

export function normalizeQuizPayload(obj: unknown): QuizQuestionSpec[] | null {
  let rawItems: unknown[] | null = null;
  if (Array.isArray(obj)) {
    rawItems = obj;
  } else if (obj && typeof obj === "object") {
    const v = obj as Record<string, unknown>;
    const candidateArray = v.quiz ?? v.questions ?? v.quizQuestions;
    if (Array.isArray(candidateArray)) {
      rawItems = candidateArray;
    } else if (typeof v.question === "string" && Array.isArray(v.options)) {
      // A real observed case: instead of a ```quiz fence per question (which the main loop already merges
      // consecutive instances of into one quiz block), the model wrote consecutive ```json fences, each
      // holding a single bare {question, options, ...} object with no wrapping array/key at all — treat
      // one such object the same as a 1-item array; extractLostQuizBlocks below merges consecutive ones.
      rawItems = [obj];
    }
  }
  if (!rawItems || rawItems.length === 0) return null;

  const normalized = rawItems.map(normalizeQuizQuestion);
  return normalized.every((q): q is QuizQuestionSpec => q !== null) ? normalized : null;
}

// The model sometimes repeats the whole "code" field inside the question text ("What happens? x = input(...) ..."),
// so the code is shown twice — once flattened into the heading. When every non-empty code line appears in the
// question in order, those lines (and any backticks/fence around them) are removed. Otherwise the question is kept
// as is, so a question that merely mentions a name from the code is never mangled.
export function questionWithoutCode(question: string, code?: string): string {
  if (!code) return question;
  const lines = code
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return question;
  let rest = question;
  let from = 0;
  for (const line of lines) {
    const at = rest.indexOf(line, from);
    if (at === -1) return question;
    rest = rest.slice(0, at) + rest.slice(at + line.length);
    from = at;
  }
  const cleaned = rest
    .replace(/```\w*|`/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\s:]+$/, "");
  return cleaned || question;
}

// The opposite case: no "code" field at all, the code written into the question on the lines after it
// ("What happens?\nquantity = int('10')\nprint(total)") — shown flattened into the heading (seen live). When the
// lines after the first one look like code, they become the code shown in its own block.
const CODE_LINE_RE = /[=()[\]]|^\s*(print|for|while|if|def|import|return)\b/;

// A label the model puts in front of the code ("code: a = 5", "Код: ..."). It is not part of the program: left in, the first line
// became `code: a = 5`, so `a` was never assigned (seen live in a quiz).
export function stripCodeLabel(code: string): string {
  return code.replace(/^\s*(?:code|код|código)\s*:[ \t]*/i, "");
}

export function splitQuestionCode(question: string, code?: string): { question: string; code?: string } {
  if (code) return { question: questionWithoutCode(question, code), code: stripCodeLabel(code) };
  const lines = question.split("\n");
  const at = lines.findIndex((l, i) => i > 0 && CODE_LINE_RE.test(l));
  if (at < 1) return { question };
  const head = lines.slice(0, at).join(" ").trim();
  const extracted = lines
    .slice(at)
    .join("\n")
    .replace(/^```\w*\n?|```\s*$/g, "")
    .trim();
  return head && extracted ? { question: head, code: stripCodeLabel(extracted) } : { question };
}
