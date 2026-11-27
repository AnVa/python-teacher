import { logEvent } from "@/lib/activity-log";
import { checkCodeRuns } from "@/lib/check-code";
import { generateMissingExercise } from "@/lib/langchain/exercise-guard";
import { type ExerciseSpec, parseExerciseJson } from "@/lib/lesson-blocks";
import { createHelperModel } from "@/lib/ollama-config";
import { buildSolutionPrompt, buildTaskContradictionPrompt, TASK_CONTRADICTION_SCHEMA } from "./prompts/exercise";

// An exercise must be solvable as written: no contradictions between the task, its starter and the data it relies
// on. Checked the way a student would hit it — a reference solution is written and RUN (with typical input() values).
// Two attempts, the second told the first one's error. An exercise that can't be solved this way is regenerated from
// the lesson text and checked again; only a solvable replacement is used. The reference solution is never shown.
async function findWorkingSolution(spec: ExerciseSpec): Promise<boolean> {
  let feedback = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await createHelperModel("exercise check").invoke([
      {
        role: "user",
        content: buildSolutionPrompt(spec, feedback),
      },
    ]);
    const code = String(res.content)
      .trim()
      .replace(/^```(?:python)?\n?/, "")
      .replace(/```\s*$/, "")
      .trim();
    if (!code) continue;
    const check = await checkCodeRuns(code, spec.instructions);
    if (check.valid) return true;
    feedback = `\n\nYour previous solution failed: ${check.error}. Fix exactly that.`;
  }
  return false;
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
    if (!contradiction && (await findWorkingSolution(spec))) return { spec, replaced: false };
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
    if (fresh && !(await contradictionIn(fresh)) && (await findWorkingSolution(fresh))) {
      logEvent("exercise check: replaced an unsolvable exercise with a checked one", "success");
      return { spec: fresh, replaced: true };
    }
    logEvent("exercise check: the replacement couldn't be verified either — the original stays", "error");
  } catch {
    // helper unavailable — keep the exercise as it is
  }
  return { spec, replaced: false };
}
