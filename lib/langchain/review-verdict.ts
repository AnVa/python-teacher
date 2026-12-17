import { exerciseScore, MISSING_CONSTRUCT_CAP } from "@/lib/lesson/mastery";
import { createHelperModel } from "@/lib/ollama/config";
import { buildSolutionVerdictPrompt, SOLUTION_VERDICT_SCHEMA } from "./prompts/exercise";
import { failedBehaviour } from "./solution-tests";

// Does the solution do what the task says? `passed` plus the requirements that were not met (for the record of what went
// wrong), or null when it could not be judged (the helper failed): an unjudged solution is never counted. Facts the app can establish itself come first and are not left to the model: a program
// that does not run, or that lacks a construct the task names, does not meet the task.
export type SolutionVerdict = { passed: boolean; score: number; unmet: string[] };

export async function judgeSolution(input: {
  task: string;
  code: string;
  run: { exitCode: number | null; stdout: string; stderr: string };
  missingKeywords: string[];
}): Promise<SolutionVerdict | null> {
  if (input.run.exitCode !== 0)
    return {
      passed: false,
      score: exerciseScore({ ran: false, met: 0, total: 1, missingConstruct: false }),
      unmet: ["the program does not run without errors"],
    };
  if (input.missingKeywords.length > 0) {
    // Not counted without asking the model (the fact is certain), but still scored: the rest of the task may well be met.
    return { passed: false, score: MISSING_CONSTRUCT_CAP, unmet: input.missingKeywords.map((w) => `uses ${w}`) };
  }
  try {
    const res = await createHelperModel("solution verdict", { format: SOLUTION_VERDICT_SCHEMA }).invoke([
      { role: "user", content: buildSolutionVerdictPrompt(input.task, input.code, input.run) },
    ]);
    const parsed = JSON.parse(String(res.content)) as { requirements?: { requirement?: unknown; met?: unknown }[] };
    const list = parsed.requirements;
    // No requirements listed means nothing was checked: that is "could not be judged", not "met".
    if (!Array.isArray(list) || list.length === 0 || list.some((r) => typeof r?.met !== "boolean")) return null;
    const unmet = list.filter((r) => r.met !== true).map((r) => String(r.requirement ?? "").slice(0, 80));
    const met = list.length - unmet.length;
    // Tests only ever overturn an acceptance: they cover what can be called, the judge the rest of the task.
    if (unmet.length === 0) unmet.push(...(await failedTests(input.task, input.code)));
    const score = exerciseScore({ ran: true, met, total: met + unmet.length, missingConstruct: false });
    return { passed: unmet.length === 0, score, unmet };
  } catch {
    return null;
  }
}

// A solution is not held up by tests that could not be written or run.
async function failedTests(task: string, code: string): Promise<string[]> {
  return failedBehaviour(task, code).catch(() => []);
}
