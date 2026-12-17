import { createHash } from "node:crypto";
import type { ExerciseSpec } from "@/lib/lesson-blocks";
import { logEvent } from "@/lib/logging/activity-log";
import { createHelperModel } from "@/lib/ollama/config";
import { tryCode } from "@/lib/python/check-code";
import { shared } from "@/lib/utils/shared-state";
import { missingRequiredKeywords } from "./exercise-facts";
import { buildSolutionPrompt } from "./prompts/exercise";
import { judgeSolution } from "./review-verdict";

const MAX_ATTEMPTS = 3;
const MAX_REMEMBERED = 50;

// Solutions that were written and run while the exercise itself was checked: "Suggest a solution" starts from them.
const remembered = shared("exercise-solutions", () => new Map<string, string>());

const keyOf = (spec: ExerciseSpec) =>
  createHash("sha256")
    .update(JSON.stringify([spec.instructions, spec.starterCode ?? ""]))
    .digest("hex");

export function rememberSolution(spec: ExerciseSpec, code: string): void {
  const key = keyOf(spec);
  remembered.delete(key);
  remembered.set(key, code);
  while (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value as string);
}

// A request of its own, without the rules of the lesson: with them the model answered "only the solution" with a whole lesson step.
export async function writeSolution(spec: ExerciseSpec, feedback: string): Promise<string> {
  const res = await createHelperModel("exercise check").invoke([{ role: "user", content: buildSolutionPrompt(spec, feedback) }]);
  const text = String(res.content).trim();
  const fenced = /```(?:python|py)?\n([\s\S]*?)```/.exec(text);
  return (fenced ? fenced[1] : text.replace(/^```(?:python|py)?\n?/, "").replace(/```\s*$/, "")).trim();
}

interface Assessment {
  passed: boolean;
  score: number;
  // What to tell the model before its next try.
  problem: string;
}

// The same judge as for the student's own code, so a suggested solution is not turned down by the review that follows.
async function assess(spec: ExerciseSpec, code: string): Promise<Assessment | null> {
  const { error, run } = await tryCode(code, spec.instructions);
  if (error !== undefined || !run) return { passed: false, score: -1, problem: `failed: ${error ?? "error"}` };
  // A program stopped by the time limit is not judged.
  if (run.timedOut) return null;
  const missingKeywords = missingRequiredKeywords(spec.instructions, code);
  const verdict = await judgeSolution({ task: spec.instructions, code, run, missingKeywords });
  return verdict && { ...verdict, problem: `does not meet these requirements: ${verdict.unmet.join("; ")}` };
}

export interface SuggestedSolution {
  code: string;
  // false: it runs, but the judge still found a requirement it does not meet.
  confirmed: boolean;
}

// A solution that runs and meets the requirements of the task, or the best one that runs, or null when none does.
export async function suggestSolution(spec: ExerciseSpec): Promise<SuggestedSolution | null> {
  let best: { code: string; score: number } | null = null;
  let feedback = "";
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const code = (attempt === 0 && remembered.get(keyOf(spec))) || (await writeSolution(spec, feedback));
    if (!code) continue;
    const result = await assess(spec, code);
    if (!result || result.passed) {
      rememberSolution(spec, code);
      return { code, confirmed: true };
    }
    logEvent(`suggested solution, try ${attempt + 1}: ${result.problem}`, "error");
    feedback = `\n\nYour previous solution:\n${code}\n\nIt ${result.problem}. Fix exactly that.`;
    if (result.score >= 0 && result.score > (best?.score ?? -1)) best = { code, score: result.score };
  }
  return best && { code: best.code, confirmed: false };
}
