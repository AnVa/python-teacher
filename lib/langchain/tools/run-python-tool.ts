import { tool } from "@langchain/core/tools";
import { z } from "zod";
import { runPythonCode } from "@/lib/python-runner";

export const runPythonTool = tool(
  async ({ code }: { code: string }) => {
    const result = await runPythonCode(code);
    return JSON.stringify({
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      timedOut: result.timedOut,
    });
  },
  {
    name: "run_python",
    description:
      "Runs a Python code snippet locally (python3, 10s timeout) and returns stdout/stderr/exit code. " +
      "Use it to check the student's solution or to demo an example before explaining it.",
    schema: z.object({
      code: z.string().describe("The full Python script source to run"),
    }),
  }
);
