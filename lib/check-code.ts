import { generateSampleInputs } from "@/lib/langchain/sample-inputs";
import { runPythonCode } from "@/lib/python-runner";
import { checkPythonSyntax } from "@/lib/python-syntax";
import { lastErrorLine } from "@/lib/utils/python-output";

// Whether code actually WORKS, not just compiles: syntax first, then a real run — with typical values fed to input()
// when the code asks for them. A run that times out is not judged (it may simply wait for more input).
// Shared by /api/check-code ("Suggest a solution") and the exercise solvability check.
export async function checkCodeRuns(code: string, instructions = ""): Promise<{ valid: boolean; error?: string }> {
  const syntax = await checkPythonSyntax(code);
  if (!syntax.valid) return { valid: false, error: syntax.error };
  const inputs = await generateSampleInputs(code, instructions);
  const run = await runPythonCode(code, inputs.length > 0 ? inputs.join("\n") + "\n" : undefined);
  if (run.timedOut || run.exitCode === 0) return { valid: true };
  return { valid: false, error: lastErrorLine(run.stderr) ?? `exit code ${run.exitCode}` };
}
