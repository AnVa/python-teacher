import { hasNonEnglishCode, type LessonBlock, type QuizCodeRunner } from "@/lib/lesson-blocks";
import { createHelperModel } from "@/lib/ollama/config";
import { lastErrorLine } from "@/lib/utils/python-output";
import { syncFinalOutputComment, syncOutputCommentPerPrint, syncOutputSection, syncPrintComments } from "./output-sync";
import { buildBrokenExamplePrompt, buildNonEnglishCodePrompt } from "./prompts/examples";

// Repairs a ```python example whose code isn't actually English — the system prompt's "code stays 100%
// English" rule (see lib/langchain/agent.ts) is strengthened repeatedly but, like every prompt rule in
// this codebase, not guaranteed to be followed (a real case recurred even right after a strengthening —
// see docs/DECISIONS.md). hasNonEnglishCode() (lib/lesson-blocks/) already withholds the "▶ Run" button from
// such a block as a last-resort safety net, but that leaves the student with an unusable, non-interactive
// example — this instead tries to actually FIX it, the same "mechanical helper task" pattern
// lib/lesson/topic-i18n.ts/lib/langchain/quiz-recovery.ts already use (a separate, tool-free, think:false Ollama
// call, not the full tutoring agent): rewrite the code with the exact same logic but English identifiers/
// strings, leaving the surrounding prose untouched.

const PYTHON_FENCE_RE = /```python\n([\s\S]*?)```/g;

async function repairOneCodeBlock(code: string): Promise<string | null> {
  try {
    const model = createHelperModel("non-English code");
    const res = await model.invoke([
      {
        role: "user",
        content: buildNonEnglishCodePrompt(code),
      },
    ]);
    let fixed = String(res.content).trim();
    // Strip a markdown fence if the model wrapped its answer in one anyway, despite being asked not to.
    fixed = fixed
      .replace(/^```(?:python)?\n?/, "")
      .replace(/```\s*$/, "")
      .trim();
    return fixed && !hasNonEnglishCode(fixed) ? fixed : null;
  } catch {
    return null;
  }
}

// Runs repair attempts one at a time, not in parallel — same reasoning as
// lib/langchain/quiz-recovery.ts's recoverLetteredQuizzes: one local Ollama process, and a lesson batch
// rarely has more than a couple of blocks needing this repair anyway. Index-based splicing (not a plain
// string .replace()) so two identical or near-identical fences in the same block can't make a later
// replacement accidentally land on an earlier occurrence.
export async function repairNonEnglishCodeBlocks(
  blocks: LessonBlock[]
): Promise<{ blocks: LessonBlock[]; repaired: number; unrepaired: number }> {
  let repaired = 0;
  let unrepaired = 0;
  const result: LessonBlock[] = [];

  for (const block of blocks) {
    if (block.kind !== "theory") {
      result.push(block);
      continue;
    }
    const markdown = block.markdown;
    const matches = [...markdown.matchAll(PYTHON_FENCE_RE)].filter((m) => hasNonEnglishCode(m[1].replace(/\n$/, "")));
    if (matches.length === 0) {
      result.push(block);
      continue;
    }

    let newMarkdown = "";
    let lastIndex = 0;
    for (const m of matches) {
      const code = m[1].replace(/\n$/, "");
      const fixed = await repairOneCodeBlock(code);
      newMarkdown += markdown.slice(lastIndex, m.index);
      if (fixed) {
        newMarkdown += "```python\n" + fixed + "\n```";
        repaired++;
      } else {
        // Couldn't produce a clean English rewrite — leave the original untouched rather than risk
        // corrupting it; hasNonEnglishCode() still withholds the Run button for it downstream.
        newMarkdown += m[0];
        unrepaired++;
      }
      lastIndex = (m.index ?? 0) + m[0].length;
    }
    newMarkdown += markdown.slice(lastIndex);
    result.push({ ...block, markdown: newMarkdown });
  }

  return { blocks: result, repaired, unrepaired };
}

// A SEPARATE, complementary repair from repairNonEnglishCodeBlocks above — catches a theory example that's
// already valid English but simply doesn't WORK: a real recurring case even after the system prompt's
// "abstract syntax pattern" rule was strengthened (see docs/DECISIONS.md) — `for element in sequence:` shown as a
// runnable example, with "element"/"sequence" never actually defined (a NameError the moment it runs).
// hasNonEnglishCode() can't catch this (the code genuinely is English) — this instead RUNS every theory
// code example (reusing the same QuizCodeRunner the quiz-code-verification path already uses — the code-block rules of
// the system prompt already asks the model to self-check examples via run_python before showing them, this
// is the same idea enforced independently rather than trusted to the model) and, for anything that errors,
// asks the model to rewrite it into one concrete, complete, self-contained example with real values
// demonstrating the same construct — then re-runs the FIX to confirm it actually works before accepting it.
// Deliberately conservative, same policy as every repair helper in this codebase: a `timedOut` run (most
// likely a legitimate example that calls input() and is waiting on stdin, not an error) is left completely
// untouched — there's no way to distinguish "broken" from "just waiting for input" without actually
// supplying input, which isn't available here; an unrepairable failure is also left as-is rather than
// risking a worse rewrite.
async function repairOneBrokenCodeBlock(
  code: string,
  runCode: QuizCodeRunner,
  label: string,
  error?: string
): Promise<{ code: string; stdout: string } | null> {
  // Up to two attempts; a failed attempt's own error is fed into the next one, so a plain mistake (e.g. a
  // required parameter after one with a default) is fixed precisely instead of rewritten from scratch.
  let current = code;
  let lastError = error;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const model = createHelperModel("broken example");
      const res = await model.invoke([
        {
          role: "user",
          content: buildBrokenExamplePrompt(lastError, current),
        },
      ]);
      const fixed = String(res.content)
        .trim()
        .replace(/^```(?:python)?\n?/, "")
        .replace(/```\s*$/, "")
        .trim();
      if (!fixed) return null;
      const result = await runCode(fixed, `${label}: re-check after the model rewrote it`);
      // A program with a window is accepted when the static check finds nothing wrong: it cannot be run here.
      if ((!result.timedOut && result.exitCode === 0) || result.checkedStatically) return { code: fixed, stdout: result.stdout };
      current = fixed;
      lastError = lastErrorLine(result.stderr ?? "");
    } catch {
      return null;
    }
  }
  return null;
}

type RunResult = Awaited<ReturnType<QuizCodeRunner>>;

interface RepairTally {
  repaired: number;
  unrepaired: number;
  outputsSynced: number;
}

interface ExampleRuns {
  // The outcome of running each example, in the order they appear in the lesson (null: the run itself failed).
  results: Promise<RunResult | null>[];
  next: number;
}

// Start every example's "does it run?" check at once — each is an independent ~30-60ms process spawn, and running them one after
// another added 0.5-1s before a batch with many examples could be shown. Only the (rare) model-driven repairs stay sequential.
function startRuns(blocks: LessonBlock[], runCode: QuizCodeRunner): ExampleRuns {
  const results: Promise<RunResult | null>[] = [];
  for (const block of blocks) {
    if (block.kind !== "theory") continue;
    for (const m of block.markdown.matchAll(PYTHON_FENCE_RE)) {
      const label = `theory example ${results.length + 1}`;
      results.push(runCode(m[1].replace(/\n$/, ""), `${label}: does it run?`).catch(() => null));
    }
  }
  return { results, next: 0 };
}

// Every claim about the output written inside the code, made to agree with the run.
const syncOutputClaims = (code: string, stdout: string) =>
  [syncPrintComments, syncOutputCommentPerPrint, syncFinalOutputComment].reduce((text, sync) => sync(text, stdout), code);

const fenced = (code: string) => "```python\n" + code + "\n```";

// One example of a theory block: the text to put in its place, and the real stdout its following "Output:" section should match
// (null when the example gave nothing to compare with).
async function checkExample(
  match: RegExpMatchArray,
  runs: ExampleRuns,
  runCode: QuizCodeRunner,
  repair: boolean,
  tally: RepairTally
): Promise<{ text: string; stdout: string | null }> {
  const code = match[1].replace(/\n$/, "");
  const label = `theory example ${runs.next + 1}`;
  const run = await runs.results[runs.next++];
  // null (the run itself failed, e.g. a network hiccup) or timedOut (likely waiting on input()) — no reliable output to compare against
  // and nothing to repair, leave the block untouched.
  if (!run || run.timedOut) return { text: match[0], stdout: null };
  if (run.exitCode === 0) {
    const synced = syncOutputClaims(code, run.stdout);
    if (synced !== code) tally.outputsSynced++;
    return { text: synced !== code ? fenced(synced) : match[0], stdout: run.stdout };
  }
  const fixed = repair ? await repairOneBrokenCodeBlock(code, runCode, label, lastErrorLine(run.stderr ?? "")) : null;
  if (fixed) {
    tally.repaired++;
    return { text: fenced(syncOutputClaims(fixed.code, fixed.stdout)), stdout: fixed.stdout };
  }
  // Kept as a runnable python block: the student can edit it and see the error — that is the experiment.
  tally.unrepaired++;
  return { text: match[0], stdout: null };
}

async function repairTheoryBlock(
  block: LessonBlock & { kind: "theory" },
  runs: ExampleRuns,
  runCode: QuizCodeRunner,
  repair: boolean,
  tally: RepairTally
): Promise<LessonBlock> {
  const markdown = block.markdown;
  const matches = [...markdown.matchAll(PYTHON_FENCE_RE)];
  if (matches.length === 0) return block;
  let out = "";
  let lastIndex = 0;
  // Real stdout of the example just emitted — applied to the text right after it (its "Output:" section).
  let pendingStdout: string | null = null;
  const emitGap = (gap: string) => {
    const synced = pendingStdout !== null ? syncOutputSection(gap, pendingStdout) : gap;
    if (synced !== gap) tally.outputsSynced++;
    out += synced;
    pendingStdout = null;
  };
  for (const m of matches) {
    emitGap(markdown.slice(lastIndex, m.index));
    lastIndex = (m.index ?? 0) + m[0].length;
    const checked = await checkExample(m, runs, runCode, repair, tally);
    out += checked.text;
    pendingStdout = checked.stdout;
  }
  emitGap(markdown.slice(lastIndex));
  return out !== markdown ? { ...block, markdown: out } : block;
}

export async function repairBrokenCodeExamples(
  blocks: LessonBlock[],
  runCode: QuizCodeRunner,
  options: { repair?: boolean } = {}
): Promise<{ blocks: LessonBlock[]; repaired: number; unrepaired: number; outputsSynced: number }> {
  const repair = options.repair !== false;
  const tally: RepairTally = { repaired: 0, unrepaired: 0, outputsSynced: 0 };
  const runs = startRuns(blocks, runCode);
  const result: LessonBlock[] = [];
  for (const block of blocks) {
    result.push(block.kind === "theory" ? await repairTheoryBlock(block, runs, runCode, repair, tally) : block);
  }
  return { blocks: result, ...tally };
}
