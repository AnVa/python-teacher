import { logEvent } from "@/lib/logging/activity-log";
import { createHelperModel } from "@/lib/ollama/config";
import { type FunctionTest, runFunctionTests } from "@/lib/python/function-tests";
import { shared } from "@/lib/utils/shared-state";
import { buildSolutionPrompt, buildSolutionTestsPrompt, SOLUTION_TESTS_SCHEMA } from "./prompts/exercise";

// Tests that decide by RUNNING whether a solution does what the task says: a judge that only reads the code accepts solutions whose printed
// output happens to look right (`value < 0` for "not greater than zero", `//` for a mean).
// The model writes the tests from the task, and a test counts only when a reference solution, written in a separate call that knows nothing of
// the tests, passes it: two independent readings of the task must agree, or a wrong test would fail a sound solution.

const MAX_TESTS = 5;
const MAX_CACHED_TASKS = 50;
const cache = shared("solution-tests", () => new Map<string, Promise<FunctionTest[]>>());

// Functions and classes of the program that the task itself names: only those can be called by a test.
export function namedInTask(task: string, code: string): string[] {
  const defined = [...code.matchAll(/^(?:async\s+)?(?:def|class)\s+(\w+)/gm)].map((m) => m[1]);
  return [...new Set(defined)].filter((name) => new RegExp(`\\b${name}\\b`).test(task));
}

async function writeTests(task: string): Promise<FunctionTest[]> {
  const res = await createHelperModel("solution tests", { format: SOLUTION_TESTS_SCHEMA, maxTokens: 1200 }).invoke([
    { role: "user", content: buildSolutionTestsPrompt(task) },
  ]);
  const parsed = JSON.parse(String(res.content)) as { tests?: Partial<Record<keyof FunctionTest, unknown>>[] };
  return (parsed.tests ?? [])
    .map((t) => ({ setup: String(t.setup ?? ""), check: String(t.check ?? "").trim() }))
    .filter((t) => t.check)
    .slice(0, MAX_TESTS);
}

async function writeReference(task: string): Promise<string> {
  const res = await createHelperModel("reference solution").invoke([
    { role: "user", content: buildSolutionPrompt({ instructions: task }, "") },
  ]);
  return String(res.content)
    .trim()
    .replace(/^```(?:python)?\n?/, "")
    .replace(/```\s*$/, "");
}

// The test uses what the task names and does not bring its own version of it (that version would be tested instead of the student's).
export function testsStudentCode(test: FunctionTest, names: string[]): boolean {
  const any = `(?:${names.join("|")})`;
  const uses = new RegExp(`\\b${any}\\b`).test(`${test.setup}\n${test.check}`);
  const redefines = new RegExp(`\\b(?:def|class)\\s+${any}\\b|^\\s*${any}\\s*=`, "m").test(test.setup);
  return uses && !redefines;
}

async function prepareTests(task: string): Promise<FunctionTest[]> {
  const reference = await writeReference(task);
  const names = namedInTask(task, reference);
  if (names.length === 0) return [];
  const tests = (await writeTests(task)).filter((t) => testsStudentCode(t, names));
  if (tests.length === 0) return [];
  const outcomes = await runFunctionTests(reference, tests);
  const agreed = tests.filter((_, i) => outcomes?.[i].status === "passed");
  logEvent(`solution tests: ${agreed.length} of ${tests.length} agree with the reference solution`);
  return agreed;
}

// The tests of a task, prepared once.
export function testsForTask(task: string): Promise<FunctionTest[]> {
  const known = cache.get(task);
  if (known) return known;
  const tests = prepareTests(task);
  cache.set(task, tests);
  tests.catch(() => cache.delete(task));
  while (cache.size > MAX_CACHED_TASKS) cache.delete(cache.keys().next().value as string);
  return tests;
}

// What the solution gets wrong, in words for the student and the review; empty when every test passes or nothing could be tested.
export async function failedBehaviour(task: string, code: string): Promise<string[]> {
  if (/\binput\s*\(/.test(code) || namedInTask(task, code).length === 0) return [];
  const tests = await testsForTask(task);
  if (tests.length === 0) return [];
  const outcomes = await runFunctionTests(code, tests);
  return (outcomes ?? []).flatMap((outcome, i) => {
    if (outcome.status !== "failed") return [];
    const { setup, check } = tests[i];
    const after = setup.trim() ? ` after \`${setup.trim().replace(/\s*\n\s*/g, "; ")}\`` : "";
    return [`\`${check}\`${after} does not hold: the code gives ${outcome.got}`];
  });
}
