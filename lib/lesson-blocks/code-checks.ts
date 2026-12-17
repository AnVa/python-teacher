import { editDistance, translit } from "@/lib/utils/text";
import type { LessonBlock, QuizCodeRunner, QuizQuestionSpec } from "./types";

// A narrow, safe repair for one specific recurring shape of "code doesn't run at all": the model
// translates Python KEYWORDS into the teaching language inside actual code — a real observed case,
// `age >= 18 и "взрослый" или "ребёнок"` inside an f-string, replacing `and`/`or` with their Russian
// translations `и`/`или` (not valid Python at all — `и` isn't a keyword, it's parsed as an undefined name).
// Only Russian is covered for now: Cyrillic letters can NEVER legitimately appear in valid Python syntax
// outside a string literal or comment, so `и`/`или`/`не` standing alone as their own token, wherever they
// appear outside a quoted string, can only be Python's `and`/`or`/`not` mistranslated — an unambiguous,
// safe signal. (Deliberately NOT attempted for Spanish: its equivalents `y`/`o`/`no` are short, extremely
// common, and genuinely valid as ordinary Python identifiers/variable names — e.g. `y = 5` — so the same
// blind replacement would corrupt real code far more often than it would fix mistranslated code.)
// String-literal-aware: only replaces the keyword token OUTSIDE quotes, so translated string content that
// happens to contain these exact words (e.g. an actual Russian string literal) is left completely
// untouched. Word-boundary-aware using \p{L}/\p{N} (not JS's ASCII-only \b, which doesn't reliably bound
// Cyrillic text) so a token is only replaced when it stands alone, not as a substring of a longer word.
// f-string-aware: a naive single-flag "inside a string" tracker misses that an f-string's `{...}`
// expression is CODE, not string content — the actual reported case was exactly this shape,
// `f'... {age >= 18 и "..." или "..."}'`, where `и`/`или` sit between the outer `'` quotes but inside a
// `{}` expression. A flat tracker treats the whole `f'...'` span as one string and never even looks at
// those tokens (confirmed live: the first version of this function silently did nothing on the real
// reported code). Tracked with a small stack of string frames ({quote, isFString, braceDepth}) — braceDepth
// > 0 means the scanner is inside that frame's `{...}` expression, i.e. back in code context despite a
// string frame being on the stack (and itself can contain a NESTED string frame, for an expression like
// `f'{x["key"]}'`). `{{`/`}}` (f-string's own escape for a literal brace) are passed through as-is rather
// than mistaken for an expression start/end.
export const RU_KEYWORD_TO_PYTHON: Record<string, string> = { и: "and", или: "or", не: "not" };

export const RU_KEYWORD_TOKENS = Object.keys(RU_KEYWORD_TO_PYTHON).sort((a, b) => b.length - a.length);

export const isWordChar = (c: string): boolean => /[\p{L}\p{N}_]/u.test(c);

export interface StringFrame {
  quote: string;
  isFString: boolean;
  braceDepth: number;
}

// One scanning step: what to write out and where to continue.
interface Step {
  out: string;
  next: number;
}

// Inside the raw text of a string literal (or the literal part of an f-string): kept as it is. An f-string `{` opens an expression, a
// doubled brace is a literal brace, and the closing quote ends the string.
function stepInsideString(code: string, i: number, top: StringFrame, stack: StringFrame[]): Step {
  const ch = code[i];
  const pair = code.slice(i, i + 2);
  if (ch === "\\" && i + 1 < code.length) return { out: pair, next: i + 2 };
  if (top.isFString && ch === "{") {
    if (code[i + 1] === "{") return { out: "{{", next: i + 2 };
    top.braceDepth = 1;
  } else if (top.isFString && ch === "}" && code[i + 1] === "}") {
    return { out: "}}", next: i + 2 };
  } else if (ch === top.quote) {
    stack.pop();
  }
  return { out: ch, next: i + 1 };
}

// The Russian keyword that starts at `i` as a whole word, if any.
function russianKeywordAt(code: string, i: number): string | null {
  const token = RU_KEYWORD_TOKENS.find((t) => code.startsWith(t, i));
  if (!token) return null;
  const before = i > 0 ? code[i - 1] : "";
  const after = code[i + token.length] ?? "";
  return !isWordChar(before) && !isWordChar(after) ? token : null;
}

// CODE context: either genuinely top-level, or inside an f-string's {...} expression (top.braceDepth > 0).
function stepInCode(code: string, i: number, stack: StringFrame[]): Step {
  const top = stack[stack.length - 1];
  const ch = code[i];
  if (top && ch === "{") top.braceDepth++;
  else if (top && ch === "}") top.braceDepth--;
  else if (ch === '"' || ch === "'") stack.push({ quote: ch, isFString: i > 0 && /f/i.test(code[i - 1]), braceDepth: 0 });
  else {
    const token = russianKeywordAt(code, i);
    if (token) return { out: RU_KEYWORD_TO_PYTHON[token], next: i + token.length };
  }
  return { out: ch, next: i + 1 };
}

export function translatePythonKeywordsBackToEnglish(code: string): string {
  let out = "";
  let i = 0;
  const stack: StringFrame[] = [];
  while (i < code.length) {
    const top = stack[stack.length - 1];
    const step = top !== undefined && top.braceDepth === 0 ? stepInsideString(code, i, top, stack) : stepInCode(code, i, stack);
    out += step.out;
    i = step.next;
  }
  return out;
}

// A structural fallback for the recurring "code stays 100% English" prompt violation (see the system
// prompt's CRITICAL rule in lib/langchain/agent.ts, strengthened twice already — once for generic/
// placeholder identifiers, once for abstract syntax patterns shown as runnable fences — and still observed
// recurring in production after both prompt fixes: a real case, `for элемент in последовательность:` shown
// as a normal runnable ```python block). Prompt-only compliance was never going to be guaranteed (the
// recurring theme of this whole file) — this instead detects the shape at RENDER time and withholds the
// misleading "▶ Run" affordance from code that isn't genuinely English, rather than trying to repair the
// identifiers themselves (picking a reasonable English name is a judgment call, not a safe mechanical
// substitution the way the fixed и/или/не keyword vocabulary below is).
// Strips string literals and `#` comments (non-English PROSE is expected and fine there — only comments/
// strings are allowed to be in the teaching language) with a simple quote-tracking scan, deliberately
// cruder than translatePythonKeywordsBackToEnglish's f-string-aware one below: an f-string `{expr}` is
// conservatively still treated as "inside the string" here, so a non-English name used ONLY inside an
// f-string expression could be missed — a false negative, not a false positive, an acceptable tradeoff for
// staying simple. Whatever code remains after stripping is real syntax/identifiers/operators — any
// non-ASCII character surviving there (Cyrillic, Spanish-specific prose, etc.) means the code itself isn't
// English, regardless of whether it's syntactically valid Python (unlike the keyword-mistranslation case,
// a non-English identifier like `переменная` doesn't error at all, which is exactly why it isn't caught by
// verifyQuizCodeAnswers' execution check).
export function stripPythonStringsAndComments(code: string): string {
  let out = "";
  let i = 0;
  let inString: string | null = null;
  while (i < code.length) {
    const ch = code[i];
    if (inString) {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === inString) inString = null;
      i++;
      continue;
    }
    if (ch === "#") {
      const nl = code.indexOf("\n", i);
      i = nl === -1 ? code.length : nl + 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inString = ch;
      i++;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

export function hasNonEnglishCode(code: string): boolean {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the control range is how "not ASCII" is spelled
  return /[^\x00-\x7F]/.test(stripPythonStringsAndComments(code));
}

export function closestNearMissOption(options: string[], actual: string): number | null {
  // Multi-line output written with a stray backslash in place of each line break ("к\о\д" for "к\nо\nд" —
  // an invalid JSON escape kept as a literal backslash by normalizeSingleQuotedJsonStrings).
  if (actual.includes("\n")) {
    const asBackslashes = actual.replace(/\n/g, "\\");
    const same = options.map((o, i) => (o.trim() === asBackslashes ? i : -1)).filter((i) => i !== -1);
    if (same.length === 1) return same[0];
  }
  if (/[а-яё]/i.test(actual)) {
    const target = translit(actual);
    const same = options.map((o, i) => (translit(o.trim()) === target ? i : -1)).filter((i) => i !== -1);
    if (same.length === 1) return same[0];
  }
  const distances = options.map((o) => editDistance(o.trim(), actual));
  const best = Math.min(...distances);
  const bestIdx = distances.indexOf(best);
  if (best === 0 || best > Math.max(1, Math.floor(actual.length * 0.2))) return null;
  if (distances.filter((d) => d === best).length !== 1) return null;
  return bestIdx;
}

type RunResult = { stdout: string; exitCode: number | null; timedOut: boolean };
type Correction = { question: string; from: number; to: number };

// Runs the code of a question; when it fails, tries the one narrow, safe repair we know (translatePythonKeywordsBackToEnglish) rather
// than giving up on the question. If the repair changed nothing (no Russian keyword mistranslation found) or the code still does not
// run, the premise genuinely can't be verified — null, and the question stays exactly as the model wrote it rather than guess at a fix
// we're not confident in.
async function runQuestionCode(
  q: QuizQuestionSpec & { code: string },
  label: string,
  runCode: QuizCodeRunner
): Promise<{ code: string; result: RunResult; translated: boolean } | null> {
  const run = async (code: string, what: string) => runCode(code, `${label}: ${what}`).catch(() => null);
  const first = await run(q.code, "checking the declared answer");
  if (!first || first.timedOut) return null;
  if (first.exitCode === 0) return { code: q.code, result: first, translated: false };
  const fixedCode = translatePythonKeywordsBackToEnglish(q.code);
  if (fixedCode === q.code) return null;
  const second = await run(fixedCode, "re-check after fixing translated keywords");
  if (!second || second.timedOut || second.exitCode !== 0) return null;
  return { code: fixedCode, result: second, translated: true };
}

// A question about what code prints.
export const OUTPUT_QUESTION_RE =
  /выведет|выведен|вывод|напечата|печата|результат|\b(prints?|printed|output|result)\b|imprim|impres[oa]|salida|resultado/i;

// Output that differs from run to run, or a question about one line of it only: the whole output is no answer there.
const UNSTABLE_CODE_RE = /\b(random|time|datetime|uuid|input|id|hash|set)\b/;
const ONE_LINE_QUESTION_RE = /\b(first|second|third|last|final)\b|перв|втор|трет|последн|primer|segund|tercer|últim/i;
const bare = (text: string) => text.replace(/[\s,'"`()]/g, "");

// No option is what the code really prints (seen live: `[2, 8, 18]` marked for a program that prints `[8, 12]`, or only the last of two printed
// lines): the marked option gets the real output. An explanation that traced the code to a wrong result goes; one for a missing line stays.
function markRealOutput(q: QuizQuestionSpec & { code: string; correctIndex: number }, actual: string): QuizQuestionSpec | null {
  const marked = q.options[q.correctIndex] ?? "";
  if (!OUTPUT_QUESTION_RE.test(q.question) || ONE_LINE_QUESTION_RE.test(q.question) || UNSTABLE_CODE_RE.test(q.code)) return null;
  if (q.options.some((option) => bare(option).includes(bare(actual)))) return null;
  const isPartOfOutput = actual.split("\n").some((line) => bare(line) === bare(marked));
  const options = q.options.map((option, i) => (i === q.correctIndex ? actual : option));
  return { ...q, options, ...(isPartOfOutput ? {} : { explanation: undefined }) };
}

// Judges one question against the real output of its code. `corrections` and `repaired` are appended to.
async function verifyQuestion(
  q: QuizQuestionSpec,
  label: string,
  runCode: QuizCodeRunner,
  corrections: Correction[],
  repaired: { question: string }[]
): Promise<QuizQuestionSpec> {
  if (!q.code || q.type === "multiple" || typeof q.correctIndex !== "number") return q;
  const ran = await runQuestionCode({ ...q, code: q.code }, label, runCode);
  if (!ran) return q;
  const { code, result } = ran;
  if (ran.translated) repaired.push({ question: q.question });

  const actual = result.stdout.trimEnd();
  const matches = q.options.flatMap((opt, i) => (opt.trim() === actual ? [i] : []));
  if (matches.length === 0 && actual.length > 0) {
    // No option equals the real output — but one may be a near-miss typo of it. Real case: code printing "код" char by char (к/о/д),
    // with the intended correct option written as "к\nо\nd" — the model slipped into a Latin "d" for the last letter, so the right
    // answer looked wrong. If exactly one option is clearly closest (small edit distance, no tie), rewrite THAT option's text to the
    // real output and point correctIndex at it.
    const near = closestNearMissOption(q.options, actual);
    if (near !== null) {
      if (near !== q.correctIndex) corrections.push({ question: q.question, from: q.correctIndex, to: near });
      repaired.push({ question: q.question });
      return { ...q, code, options: q.options.map((o, i) => (i === near ? actual : o)), correctIndex: near };
    }
  }
  if (matches.length === 0 && actual.length > 0) {
    const real = markRealOutput({ ...q, code, correctIndex: q.correctIndex }, actual);
    if (real) {
      repaired.push({ question: q.question });
      return real;
    }
  }
  const unchanged = code === q.code ? q : { ...q, code };
  if (matches.length !== 1 || matches[0] === q.correctIndex) return unchanged;
  corrections.push({ question: q.question, from: q.correctIndex, to: matches[0] });
  return { ...q, code, correctIndex: matches[0] };
}

export async function verifyQuizCodeAnswers(
  blocks: LessonBlock[],
  runCode: QuizCodeRunner
): Promise<{
  blocks: LessonBlock[];
  corrections: Correction[];
  repaired: { question: string }[];
}> {
  const corrections: Correction[] = [];
  const repaired: { question: string }[] = [];
  let questionCounter = 0;
  const newBlocks = await Promise.all(
    blocks.map(async (block) => {
      if (block.kind !== "quiz") return block;
      const questions = await Promise.all(
        block.questions.map((q) => {
          const label = q.code && q.type !== "multiple" && typeof q.correctIndex === "number" ? `quiz question ${++questionCounter}` : "";
          return verifyQuestion(q, label, runCode, corrections, repaired);
        })
      );
      return { ...block, questions };
    })
  );
  return { blocks: newBlocks, corrections, repaired };
}
