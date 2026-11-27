import { logEvent } from "@/lib/activity-log";
import { generateQuizQuestions } from "@/lib/langchain/exercise-guard";
import { type LessonBlock, type QuizQuestionSpec, splitQuestionCode } from "@/lib/lesson-blocks";
import { createHelperModel } from "@/lib/ollama-config";
import { runPythonCode } from "@/lib/python-runner";
import {
  buildBlindAnswerPrompt,
  buildDuplicateOptionsPrompt,
  buildQuestionFitsOptionsPrompt,
  buildQuestionKindRepairPrompt,
  buildQuestionRepairPrompt,
  buildSamePairPrompt,
  CORRECT_OPTIONS_SCHEMA,
  DUPLICATE_OPTIONS_SCHEMA,
  QUESTION_FIT_SCHEMA,
} from "./prompts/quiz";
import { callsUndefinedFunction, codeRevealsAnswer, OUTPUT_QUESTION_RE } from "./quiz-leak";

// Quiz questions WITHOUT code have no run to check them against, and a real one had no correct option at all ("which
// function returns True for an empty string?" — bool(''), str(), int(), float()), with bool('') marked correct and the
// explanation itself saying bool('') is False. The helper model answers each such question blind (it never sees the
// marked answer); a question it can't answer, or answers differently, is repaired or else dropped — a missing question costs little,
// a wrong "correct" answer teaches something false. A quiz never loses its last question here (the block stays).
// Whether the marked option has a twin: another option that means the same thing, so two options are right. false when the
// helper could not say.
async function markedOptionHasTwin(q: QuizQuestionSpec): Promise<boolean> {
  try {
    const res = await createHelperModel("quiz options", { format: DUPLICATE_OPTIONS_SCHEMA }).invoke([
      { role: "user", content: buildDuplicateOptionsPrompt(q) },
    ]);
    const parsed = JSON.parse(String(res.content)) as { same?: unknown };
    if (!Array.isArray(parsed.same)) return false;
    // A pair of an option with itself ([1, 1], seen live from the helper) is no twin: it threw out a sound question.
    const pairs = parsed.same.filter(
      (pair): pair is number[] => Array.isArray(pair) && pair.length === 2 && pair[0] !== pair[1] && pair.includes(q.correctIndex as number)
    );
    for (const [i, j] of pairs) {
      const answer = await createHelperModel("quiz options confirm").invoke([
        { role: "user", content: buildSamePairPrompt(q.question, q.options[i] ?? "", q.options[j] ?? "") },
      ]);
      if (/^\s*(yes|да)\b/i.test(String(answer.content))) return true;
    }
    return false;
  } catch {
    return false;
  }
}

// The numbers of all options the helper finds correct; null when it could not answer.
async function correctOptions(q: QuizQuestionSpec, output?: string): Promise<number[] | null> {
  const res = await createHelperModel("quiz check", { format: CORRECT_OPTIONS_SCHEMA }).invoke([
    { role: "user", content: buildBlindAnswerPrompt(q, output) },
  ]);
  const parsed = JSON.parse(String(res.content)) as { correct?: unknown };
  if (!Array.isArray(parsed.correct)) return null;
  const set = [...new Set(parsed.correct.filter((n): n is number => Number.isInteger(n) && n >= 0 && n < q.options.length))];
  return set.sort((a, b) => a - b);
}

// A question the blind answer disagreed with is first REPAIRED by rewording only the question sentence so that the
// option already marked correct is the one true answer (e.g. "returns True for an empty string" → "returns False for
// an empty string" when bool('') is marked). Options, marked index and explanation stay — a full JSON rewrite was
// too hard for the small helper model (it put its reasoning into the explanation and broke the JSON). The repair is
// accepted only if a second blind answer picks the marked option; otherwise the question is dropped.
async function repairQuestion(q: QuizQuestionSpec): Promise<QuizQuestionSpec | null> {
  if (typeof q.correctIndex !== "number") return null;
  const res = await createHelperModel("quiz check").invoke([
    {
      role: "user",
      content: buildQuestionRepairPrompt(q),
    },
  ]);
  const question = String(res.content)
    .trim()
    .split("\n")[0]
    .replace(/^["'«]|["'»]$/g, "")
    .trim();
  if (!question || question === q.question || question.length > 300) return null;
  const repaired = { ...q, question };
  const again = await correctOptions(repaired);
  return again?.length === 1 && again[0] === q.correctIndex ? repaired : null;
}

// A question that points at code which is not there ("What will the following code print?" with nothing under it —
// seen live: the code existed only in the explanation) cannot be answered by anyone. Detected by the wording, in the
// three lesson languages.

const POINTS_AT_CODE_RE =
  // [а-яё] instead of \w: \w does not match Cyrillic.
  /(следующ|этого|данного|приведённ|приведен|указанн|нижеприведённ)[а-яё]*\s+(код[а-яё]*|программ[а-яё]*|фрагмент[а-яё]*)|\b(the following|this|the given|the above|below)\s+(code|snippet|program)\b|\b(siguiente|este|el siguiente)\s+(código|fragmento)\b/i;

// Writing the missing snippet from the explanation did not work with the small helper (tried: it picked code that
// prints something else). Instead the question is REPLACED by a fresh one written from the lesson text, with its code in
// the `code` field; the normal checks below (blind answer, run-based answer check) then judge the new question like any other.
function lessonTextOf(blocks: LessonBlock[]): string {
  return blocks
    .filter((b): b is Extract<LessonBlock, { kind: "theory" }> => b.kind === "theory")
    .map((b) => b.markdown)
    .join("\n\n")
    .slice(0, 6000);
}

async function replacementQuestion(lessonText: string, language: string): Promise<QuizQuestionSpec | null> {
  if (!lessonText.trim()) return null;
  const generated = await generateQuizQuestions(lessonText, language).catch(() => null);
  return generated?.find((g) => g.code || !POINTS_AT_CODE_RE.test(g.question)) ?? null;
}

// Whether the question and its options are the same kind of thing (not "which call?" over function definitions). true when the helper
// could not say.
async function questionFitsOptions(q: QuizQuestionSpec): Promise<boolean> {
  try {
    const res = await createHelperModel("quiz fit", { format: QUESTION_FIT_SCHEMA }).invoke([
      { role: "user", content: buildQuestionFitsOptionsPrompt(q) },
    ]);
    return (JSON.parse(String(res.content)) as { same_kind?: unknown }).same_kind !== false;
  } catch {
    return true;
  }
}

// A question that does not fit its options is reworded (the sentence only; the options and the answer stay) and accepted when the
// reworded one fits; null when it could not be fixed.
async function rewordToFitOptions(q: QuizQuestionSpec): Promise<QuizQuestionSpec | null> {
  try {
    const res = await createHelperModel("quiz fit").invoke([{ role: "user", content: buildQuestionKindRepairPrompt(q) }]);
    const question = String(res.content)
      .trim()
      .split("\n")[0]
      .replace(/^["'«]|["'»]$/g, "")
      .trim();
    if (!question || question === q.question || question.length > 300) return null;
    const reworded = { ...q, question };
    return (await questionFitsOptions(reworded)) ? reworded : null;
  } catch {
    return null;
  }
}

export async function checkQuizAnswers(
  blocks: LessonBlock[],
  language = "English"
): Promise<{ blocks: LessonBlock[]; dropped: number; fixed: number }> {
  let dropped = 0;
  let fixedCount = 0;
  const out: LessonBlock[] = [];
  for (const block of blocks) {
    if (block.kind !== "quiz") {
      out.push(block);
      continue;
    }
    const kept: QuizQuestionSpec[] = [];
    for (const raw of block.questions) {
      // Code written into the question text goes into the code field, so the run-based check can see it too.
      const split = splitQuestionCode(raw.question, raw.code);
      let q: QuizQuestionSpec = { ...raw, question: split.question, code: split.code };
      // A question that talks about code it does not have cannot be answered: replace it with a fresh one (then checked
      // like any other), or drop it when the quiz has other questions.
      if (!q.code && POINTS_AT_CODE_RE.test(q.question)) {
        const replacement = await replacementQuestion(lessonTextOf(blocks), language);
        if (replacement) {
          logEvent(
            `quiz check: replaced a question that refers to code it does not have — "${q.question}" → "${replacement.question}"`,
            "success"
          );
          q = replacement;
          fixedCount++;
        } else if (block.questions.length > 1) {
          dropped++;
          logEvent(`quiz check: dropped a question that refers to code it does not have — "${q.question}"`, "error");
          continue;
        } else {
          logEvent(`quiz check: a question refers to code it does not have and no replacement could be made — "${q.question}"`, "error");
        }
      }
      // A question about calls of a function whose definition is not shown cannot be judged: a fresh question replaces it; when none can be
      // made it stays (not dropped) with a note in the log.
      if (callsUndefinedFunction(q)) {
        const replacement = await replacementQuestion(lessonTextOf(blocks), language);
        if (replacement && !callsUndefinedFunction(replacement)) {
          logEvent(
            `quiz check: replaced a question about a function that is not shown — "${q.question}" → "${replacement.question}"`,
            "success"
          );
          q = replacement;
          fixedCount++;
        } else {
          logEvent(
            `quiz check: a question is about a function that is not shown and no replacement could be made — kept — "${q.question}"`,
            "error"
          );
        }
      }
      // The code must not give the answer away: a fresh question replaces it, or it is dropped when the quiz has others.
      if (codeRevealsAnswer(q)) {
        const replacement = await replacementQuestion(lessonTextOf(blocks), language);
        if (replacement && !codeRevealsAnswer(replacement)) {
          logEvent(
            `quiz check: replaced a question whose code gives the answer away — "${q.question}" → "${replacement.question}"`,
            "success"
          );
          q = replacement;
          fixedCount++;
        } else {
          logEvent(`quiz check: a question's code gives the answer away and no replacement could be made — "${q.question}"`, "error");
        }
      }
      // The question and its options must be the same kind of thing.
      if (!(await questionFitsOptions(q))) {
        const reworded = await rewordToFitOptions(q);
        if (reworded) {
          logEvent(`quiz check: reworded a question that did not fit its options — "${q.question}" → "${reworded.question}"`, "success");
          q = reworded;
          fixedCount++;
        } else {
          logEvent(`quiz check: a question does not fit its options and could not be reworded — "${q.question}"`, "error");
        }
      }
      // A checkbox question: the helper answers it blind and its set of right options must be exactly the marked one.
      if (q.type === "multiple") {
        const marked = [...new Set(q.correctIndexes ?? [])].sort((a, b) => a - b);
        const set = await correctOptions(q).catch(() => null);
        if (set !== null && (set.length !== marked.length || set.some((n, i) => n !== marked[i]))) {
          logEvent(
            `quiz check: a checkbox question's marked answers look wrong (helper: ${set.join(", ") || "none"}; marked: ${marked.join(", ")}) — kept as written — "${q.question}"`,
            "error"
          );
        }
        kept.push(q);
        continue;
      }
      if (typeof q.correctIndex !== "number") {
        kept.push(q);
        continue;
      }
      // A code question is judged by running the code (verifyQuizCodeAnswers) when the output is one of the options. When it
      // is not (a question about the code, not about its output: "which expression returns False?" with options that were
      // never printed), nothing checks it, and a wrong marked answer used to stay (seen live: `not []` marked as the one that
      // returns False). The helper then answers it blind, given the code AND its real output.
      let output: string | undefined;
      if (q.code) {
        const outputQuestion = OUTPUT_QUESTION_RE.test(q.question);
        if (outputQuestion || /\binput\s*\(/.test(q.code)) {
          kept.push(q);
          continue;
        }
        const run = await runPythonCode(q.code).catch(() => null);
        if (!run || run.exitCode !== 0) {
          kept.push(q);
          continue;
        }
        output = run.stdout;
        if (q.options.some((o) => o.trim() === output?.trim())) {
          kept.push(q); // the run-based check decides this one
          continue;
        }
      }
      let set: number[] | null = null;
      let twin = false;
      try {
        set = await correctOptions(q, output);
      } catch {
        set = null; // helper unavailable — keep the question rather than guess
      }
      if (set === null) {
        kept.push(q);
        continue;
      }
      if (set.length === 1 && set[0] === q.correctIndex) {
        // Right answer, but is it the ONLY right option? Two options with one meaning make a question that punishes a correct choice.
        if (!(await markedOptionHasTwin(q))) {
          kept.push(q);
          continue;
        }
        twin = true;
      }
      // The marked option is among several that are right: the options overlap, and rewording the question does not fix that.
      const ambiguous = twin || (set.length > 1 && set.includes(q.correctIndex as number));
      // Rewording the question sentence cannot fix a question about code either: only text questions are repaired.
      const repaired = q.code || ambiguous ? null : await repairQuestion(q).catch(() => null);
      if (repaired) {
        kept.push(repaired);
        fixedCount++;
        logEvent(`quiz check: repaired a question whose marked answer was wrong — "${q.question}" → "${repaired.question}"`, "success");
        continue;
      }
      // Several options are right (the helper lists them and the marked one is among them): the question becomes a checkbox question with
      // exactly those options, which is what it really is. A radio button cannot express it ("which call passes age and city as keyword
      // arguments?" with both orders of the keywords among the options).
      if (set !== null && set.length > 1 && set.includes(q.correctIndex as number) && set.length < q.options.length) {
        const { correctIndex: _single, ...rest } = q;
        kept.push({ ...rest, type: "multiple", correctIndexes: set });
        fixedCount++;
        logEvent(
          `quiz check: a question had several correct options (${set.join(", ")}) — turned into a checkbox question — "${q.question}"`,
          "success"
        );
        continue;
      }
      // Not dropped: a helper that disagrees is often the one that is wrong (it called two different outcomes "the same thing"), and a quiz
      // question that is missing is worse than one that may be imperfect.
      logEvent(
        ambiguous
          ? `quiz check: a question may have several correct options (${twin ? "two options mean the same" : set.join(", ")}) — kept as written — "${q.question}"`
          : `quiz check: a question's marked answer looks wrong to the helper — kept as written — "${q.question}"`,
        "error"
      );
      kept.push(q);
    }
    if (kept.length > 0) {
      out.push({ ...block, questions: kept });
      continue;
    }
    // Every question of the block failed: a fresh one from the lesson text, or the block as it was (never an empty quiz).
    const fresh = await replacementQuestion(lessonTextOf(blocks), language);
    if (fresh) {
      fixedCount++;
      logEvent(`quiz check: replaced a quiz whose questions all failed the check with "${fresh.question}"`, "success");
      out.push({ ...block, questions: [fresh] });
    } else {
      logEvent("quiz check: every question of a quiz failed the check and no replacement could be made — it stays as written", "error");
      out.push(block);
    }
  }
  return { blocks: out, dropped, fixed: fixedCount };
}
