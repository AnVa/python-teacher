import { generateMissingExercise } from "@/lib/langchain/exercise-guard";
import { type ExerciseSpec, parseExerciseJson } from "@/lib/lesson-blocks";
import { dropWrongExpectedOutput } from "@/lib/lesson-blocks/expected-output";
import { logEvent } from "@/lib/logging/activity-log";
import { createHelperModel } from "@/lib/ollama/config";
import { checkCodeRuns } from "@/lib/python/check-code";
import { runPythonCode } from "@/lib/python/runner";
import { rememberSolution, writeSolution } from "./exercise-solution";
import { buildTaskContradictionPrompt, TASK_CONTRADICTION_SCHEMA } from "./prompts/exercise";

// An exercise must be solvable as written: no contradictions between the task, its starter and the data it relies
// on. Checked the way a student would hit it — a reference solution is written and RUN (with typical input() values).
// Two attempts, the second told the first one's error. An exercise that can't be solved this way is regenerated from
// the lesson text and checked again; only a solvable replacement is used. The reference solution is kept for "Suggest a solution" (exercise-solution.ts).
async function findWorkingSolution(spec: ExerciseSpec): Promise<string | null> {
  let feedback = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const code = await writeSolution(spec, feedback);
    if (!code) continue;
    const check = await checkCodeRuns(code, spec.instructions);
    if (check.valid) return code;
    feedback = `\n\nYour previous solution failed: ${check.error}. Fix exactly that.`;
  }
  return null;
}

// The task with a promised output removed when the solution prints something else. A program that waits for input prints nothing
// comparable here, so it is left alone.
async function withCheckedOutput(spec: ExerciseSpec, solution: string): Promise<ExerciseSpec | null> {
  if (/\binput\s*\(/.test(solution)) return null;
  const run = await runPythonCode(solution);
  if (run.exitCode !== 0 || run.skipped || run.timedOut || !run.stdout.trim()) return null;
  const fixed = dropWrongExpectedOutput(spec, run.stdout);
  if (fixed) logEvent(`exercise check: removed a wrong expected output from "${spec.instructions.slice(0, 60)}…"`, "success");
  return fixed;
}

// The reason when the task cannot hold together (see TASK_CONTRADICTION_SCHEMA), else null (also when the helper could not say).
async function contradictionIn(spec: ExerciseSpec): Promise<string | null> {
  try {
    const res = await createHelperModel("exercise contradiction", { format: TASK_CONTRADICTION_SCHEMA }).invoke([
      { role: "user", content: buildTaskContradictionPrompt(spec.instructions) },
    ]);
    const parsed = JSON.parse(String(res.content)) as { contradictory?: unknown; reason?: unknown };
    return parsed.contradictory === true ? String(parsed.reason ?? "its requirements contradict each other") : null;
  } catch {
    return null;
  }
}

export async function ensureSolvableExercise(
  spec: ExerciseSpec,
  lessonText: string,
  language: string
): Promise<{ spec: ExerciseSpec; replaced: boolean }> {
  try {
    const contradiction = await contradictionIn(spec);
    const solution = contradiction ? null : await findWorkingSolution(spec);
    if (solution) {
      const fixed = await withCheckedOutput(spec, solution);
      rememberSolution(fixed ?? spec, solution);
      return { spec: fixed ?? spec, replaced: fixed !== null };
    }
    logEvent(
      contradiction
        ? `exercise check: the task contradicts itself (${contradiction}) — "${spec.instructions.slice(0, 60)}…" — regenerating the exercise`
        : `exercise check: no working solution for "${spec.instructions.slice(0, 60)}…" — regenerating the exercise`,
      "error"
    );
    const block = await generateMissingExercise(
      lessonText,
      `Replace the previous exercise: ${contradiction ? `its requirements contradict each other (${contradiction})` : "it could not be solved as written"}.`,
      language
    );
    const fresh = block ? parseExerciseJson(block.replace(/^```exercise\n|\n```$/g, "")) : null;
    const freshSolution = fresh && !(await contradictionIn(fresh)) ? await findWorkingSolution(fresh) : null;
    if (fresh && freshSolution) {
      logEvent("exercise check: replaced an unsolvable exercise with a checked one", "success");
      const checked = (await withCheckedOutput(fresh, freshSolution)) ?? fresh;
      rememberSolution(checked, freshSolution);
      return { spec: checked, replaced: true };
    }
    logEvent("exercise check: the replacement couldn't be verified either — the original stays", "error");
  } catch {
    // helper unavailable — keep the exercise as it is
  }
  return { spec, replaced: false };
}
