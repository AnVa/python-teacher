import { generateSampleInputs } from "@/lib/langchain/sample-inputs";
import { type RunResult, runPythonCode } from "@/lib/python/runner";
import { checkPythonSyntax } from "@/lib/python/syntax";
import { lastErrorLine } from "@/lib/utils/python-output";

// Whether code actually WORKS, not just compiles: syntax first, then a real run — with typical values fed to input()
// when the code asks for them. A run that times out is not judged (it may simply wait for more input).
// `run` is missing when the code did not compile, `error` when it works.
export async function tryCode(code: string, instructions = ""): Promise<{ error?: string; run?: RunResult }> {
  const syntax = await checkPythonSyntax(code);
  if (!syntax.valid) return { error: syntax.error ?? "SyntaxError" };
  const inputs = await generateSampleInputs(code, instructions);
  const run = await runPythonCode(code, inputs.length > 0 ? inputs.join("\n") + "\n" : undefined);
  if (run.timedOut || run.exitCode === 0) return { run };
  return { run, error: lastErrorLine(run.stderr) ?? `exit code ${run.exitCode}` };
}

export async function checkCodeRuns(code: string, instructions = ""): Promise<{ valid: boolean; error?: string }> {
  const { error } = await tryCode(code, instructions);
  return error === undefined ? { valid: true } : { valid: false, error };
}
