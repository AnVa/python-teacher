import { logEvent } from "@/lib/logging/activity-log";
import { createHelperModel } from "@/lib/ollama/config";
import { buildSampleInputsPrompt } from "./prompts/exercise";

// Values a typical user would type for a program's input() calls, so the program can be run hands-free (the "Check"
// button, and checking a suggested solution before it is put into the editor). Best-effort: [] on any failure.
export async function generateSampleInputs(code: string, instructions = ""): Promise<string[]> {
  const calls = (code.match(/\binput\s*\(/g) ?? []).length;
  if (calls === 0) return [];
  try {
    const res = await createHelperModel("input() values").invoke([
      {
        role: "user",
        content: buildSampleInputsPrompt(code, instructions),
      },
    ]);
    const match = String(res.content).match(/\[[\s\S]*\]/);
    const parsed: unknown = match ? JSON.parse(match[0]) : [];
    const inputs = Array.isArray(parsed) ? parsed.map((v) => String(v)).slice(0, 6) : [];
    logEvent(`sample-inputs: ${JSON.stringify(inputs)} for ${calls} input() call(s)`);
    return inputs;
  } catch {
    return [];
  }
}
