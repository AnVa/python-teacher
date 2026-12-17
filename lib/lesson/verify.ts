import { getUserLanguage } from "@/lib/excel";
import { repairBrokenCodeExamples, repairNonEnglishCodeBlocks } from "@/lib/langchain/code-repair";
import { alignExamplesWithText } from "@/lib/langchain/example-consistency";
import { generateMissingExercise, prepareExerciseInput } from "@/lib/langchain/exercise-guard";
import { ensureSolvableExercise } from "@/lib/langchain/exercise-solvability";
import { checkQuizAnswers } from "@/lib/langchain/quiz-check";
import { recoverLetteredQuizzes } from "@/lib/langchain/quiz-recovery";
import {
  type LessonBlock,
  parseExerciseJson,
  type QuizCodeRunner,
  stripSolutionFromStarter,
  verifyQuizCodeAnswers,
} from "@/lib/lesson-blocks";
import { logEvent } from "@/lib/logging/activity-log";
import { runPythonCode } from "@/lib/python/runner";
import { OUTPUT_LIMIT_NOTICE } from "@/lib/python/session";
import { isValidPythonSyntax } from "@/lib/python/syntax";
import { lastErrorLine } from "@/lib/utils/python-output";

// Server-side verification/repair of a freshly generated (or restored) batch of lesson blocks, called by
// the lesson page through POST /api/verify-blocks before it shows the batch. Used to run in the browser,
// which meant the helper model calls (lettered-quiz recovery, code repair) went from the browser straight
// to Ollama: invisible in the Terminal panel, outside lib/ollama/priority.ts (a background prefetch kept
// competing with them), and broken if Ollama ever lives on another host.

// Runs one snippet for a check and logs it as ONE readable "auto-check" line (what was checked, ✓/✗, the
// real error) — same format /api/run-python uses for purpose: "verify".
export const runCheck: QuizCodeRunner = async (code, label = "content check") => {
  const result = await runPythonCode(code);
  const errorLine = result.exitCode !== 0 ? lastErrorLine(result.stderr) : undefined;
  const outcome = result.skipped
    ? `⏭ ${result.stderr}`
    : result.timedOut
      ? result.stderr.includes(OUTPUT_LIMIT_NOTICE)
        ? "⏱ endless output (an infinite loop, maybe on purpose) — left as is"
        : "⏱ timed out (probably waits for input) — left as is"
      : result.exitCode === 0
        ? "✓ runs"
        : `✗ ${errorLine ?? `exit code ${result.exitCode}`}`;
  logEvent(
    `🔎 auto-check · ${label} — ${outcome}  (${code.length} chars, ${result.durationMs}ms)`,
    result.exitCode === 0 ? "success" : "info"
  );
  return result;
};

// A real observed case: the model's own quiz JSON had `correctIndex` pointing at the WRONG option — its
// explanation correctly reasoned through the code's actual behavior, but the declared correct answer
// disagreed with that reasoning (and with what the code actually prints). Since a "what does this code
// print?" question has an objectively checkable answer, this actually runs it and corrects correctIndex if
// exactly one option's text matches the real output — see the detailed reasoning on verifyQuizCodeAnswers
// itself for why this is deliberately conservative (only ever corrects, never invents an answer, and only
// when a single option matches unambiguously). Best-effort: swallows its own errors and returns the
// original blocks unchanged rather than ever blocking the lesson on this check.
// A model-written exercise whose starter code doesn't even compile is broken for the student (seen live: a
// starter with a SyntaxError). It's regenerated from the theory before it (same helper as a missing exercise);
// if that doesn't yield a valid starter either, the starter is replaced by a comment-only scaffold.
const EMPTY_STARTER = "# Write your code here\n";

async function fixBrokenExercises(blocks: LessonBlock[], user: string): Promise<{ blocks: LessonBlock[]; fixed: number }> {
  let fixed = 0;
  const language = await getUserLanguage(user).catch(() => "English");
  const out: LessonBlock[] = [];
  for (let i = 0; i < blocks.length; i++) {
    let block = blocks[i];
    if (block.kind === "exercise") {
      const stripped = stripSolutionFromStarter(block.spec.starterCode ?? "");
      if (stripped) {
        block = { kind: "exercise", spec: { ...block.spec, starterCode: stripped } };
        fixed++;
      }
    }
    if (block.kind === "exercise" && (await isValidPythonSyntax(block.spec.starterCode ?? ""))) {
      const withInput = await prepareExerciseInput(block.spec.instructions, block.spec.starterCode ?? "");
      if (withInput) {
        out.push({ kind: "exercise", spec: { ...block.spec, starterCode: withInput } });
        fixed++;
        continue;
      }
    }
    if (block.kind !== "exercise" || (await isValidPythonSyntax(block.spec.starterCode ?? ""))) {
      out.push(block);
      continue;
    }
    const before = [...out].reverse().find((b) => b.kind === "theory");
    const lessonText = before && before.kind === "theory" ? before.markdown : block.spec.instructions;
    const regenerated = await generateMissingExercise(lessonText, "Replace the previous exercise, which was broken.", language);
    const spec = regenerated ? parseExerciseJson(regenerated.replace(/^```exercise\n|\n```$/g, "")) : null;
    if (spec && (await isValidPythonSyntax(spec.starterCode ?? ""))) {
      out.push({ kind: "exercise", spec });
    } else {
      out.push({ kind: "exercise", spec: { ...block.spec, starterCode: EMPTY_STARTER } });
    }
    fixed++;
  }
  return { blocks: out, fixed };
}

// Every exercise, in its final form, must be solvable: see ensureSolvableExercise.
async function checkExercisesSolvable(blocks: LessonBlock[], user: string): Promise<{ blocks: LessonBlock[]; replaced: number }> {
  const language = await getUserLanguage(user).catch(() => "English");
  const out: LessonBlock[] = [];
  let replaced = 0;
  for (const block of blocks) {
    if (block.kind !== "exercise") {
      out.push(block);
      continue;
    }
    const before = [...out].reverse().find((b) => b.kind === "theory");
    const lessonText = before && before.kind === "theory" ? before.markdown : block.spec.instructions;
    const result = await ensureSolvableExercise(block.spec, lessonText, language);
    if (result.replaced) replaced++;
    out.push(result.replaced ? { ...block, spec: result.spec } : block);
  }
  return { blocks: out, replaced };
}

export async function verifyLessonBlocks(
  blocks: LessonBlock[],
  topicId: string,
  user?: string
): Promise<{ blocks: LessonBlock[]; changed: boolean }> {
  try {
    const exercises = user ? await fixBrokenExercises(blocks, user) : { blocks, fixed: 0 };
    blocks = exercises.blocks;
    const solvable = user ? await checkExercisesSolvable(blocks, user) : { blocks, replaced: 0 };
    blocks = solvable.blocks;
    // Explanation vs example: run first so the later output sync/repair steps work on the final examples.
    const aligned = await alignExamplesWithText(blocks, user ? await getUserLanguage(user).catch(() => "English") : "English", runCheck);
    blocks = aligned.blocks;
    // Structural recovery (prose "A) ... B) ..." → a real quiz block) runs before the code-answer check
    // below, so a recovered question with a `code` field (unlikely, but not impossible) still gets its
    // correctIndex verified the same way an intentionally-authored one would.
    const { blocks: withRecovered, recovered } = await recoverLetteredQuizzes(blocks);
    for (const r of recovered) {
      logEvent(`verify ${topicId}: recovered a quiz written as plain lettered text — "${r.question}"`, "success");
    }
    // Questions without code are answered blind by the helper; disagreeing ones are dropped (see quiz-check.ts).
    const {
      blocks: checkedQuizzes,
      dropped: quizDropped,
      fixed: quizFixed,
    } = await checkQuizAnswers(withRecovered, user ? await getUserLanguage(user).catch(() => "English") : "English");
    const { blocks: verified, corrections, repaired } = await verifyQuizCodeAnswers(checkedQuizzes, runCheck);
    const changedByRecovery = recovered.length > 0;
    for (const r of repaired) {
      logEvent(
        `verify ${topicId}: repaired a quiz question's code — it didn't run as written (likely a ` +
          `keyword mistranslated into the teaching language), fixed and re-verified — "${r.question}"`,
        "error"
      );
    }
    for (const c of corrections) {
      logEvent(
        `verify ${topicId}: corrected a quiz answer — the model's declared correctIndex (${c.from}) ` +
          `didn't match the code's actual output, option ${c.to} does — "${c.question}"`,
        "error"
      );
    }
    // Theory code examples whose code isn't actually English (see hasNonEnglishCode() in
    // lib/lesson-blocks/) — rewrites them into English instead of just withholding the "▶ Run" button,
    // so the student gets a usable example rather than an inert one.
    const { blocks: withCodeFixed, repaired: codeRepaired, unrepaired: codeUnrepaired } = await repairNonEnglishCodeBlocks(verified);
    if (codeRepaired > 0) {
      logEvent(`verify ${topicId}: translated ${codeRepaired} code example(s) back to English`, "success");
    }
    if (codeUnrepaired > 0) {
      logEvent(
        `verify ${topicId}: ${codeUnrepaired} non-English code example(s) could not be auto-translated — shown as static/non-runnable`,
        "error"
      );
    }
    // A SEPARATE check from the English-language one above: catches a theory example that's valid English
    // but simply doesn't run — the recurring "abstract syntax pattern shown as a runnable fence" bug (e.g.
    // `for element in sequence:`, never actually defined) in its own-language form. Runs every theory code
    // example for real and asks the model to fix whichever ones error, re-verifying the fix actually works
    // before accepting it — see repairBrokenCodeExamples()'s own comment in lib/langchain/code-repair.ts.
    const {
      blocks: withWorkingCode,
      repaired: brokenRepaired,
      unrepaired: brokenUnrepaired,
      outputsSynced,
    } = await repairBrokenCodeExamples(withCodeFixed, runCheck);
    if (outputsSynced > 0) {
      logEvent(`verify ${topicId}: corrected ${outputsSynced} hand-written output claim(s) to match the real output`, "success");
    }
    if (brokenRepaired > 0) {
      logEvent(`verify ${topicId}: fixed ${brokenRepaired} code example(s) that didn't actually run`, "success");
    }
    if (brokenUnrepaired > 0) {
      logEvent(`verify ${topicId}: ${brokenUnrepaired} broken code example(s) could not be auto-fixed`, "error");
    }
    return {
      blocks: withWorkingCode,
      changed:
        exercises.fixed > 0 ||
        solvable.replaced > 0 ||
        aligned.fixed > 0 ||
        quizDropped > 0 ||
        quizFixed > 0 ||
        changedByRecovery ||
        corrections.length > 0 ||
        repaired.length > 0 ||
        codeRepaired > 0 ||
        brokenRepaired > 0 ||
        outputsSynced > 0,
    };
  } catch {
    return { blocks, changed: false };
  }
}

// Chat replies and exercise reviews aren't lesson blocks, but their ```python examples must work just as
// much — same run + repair as a theory block. Best-effort: any failure returns the markdown unchanged.
export async function repairMarkdownCode(markdown: string): Promise<{ markdown: string; changed: boolean }> {
  try {
    if (!/```python\n/.test(markdown)) return { markdown, changed: false };
    const { blocks, repaired } = await repairBrokenCodeExamples([{ kind: "theory", markdown }], runCheck);
    const fixed = blocks[0]?.kind === "theory" ? blocks[0].markdown : markdown;
    if (repaired > 0) logEvent(`verify chat reply: fixed ${repaired} code example(s) that didn't run`, "success");
    return { markdown: fixed, changed: fixed !== markdown };
  } catch {
    return { markdown, changed: false };
  }
}
