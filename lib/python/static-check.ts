import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { isolatedPython, makeRunDir } from "./isolation";

// A program that opens a window cannot be run in the background, so a mistake in a model-written one (seen live:
// `canvas.grid()` on Matplotlib's canvas, which has no such method) went unnoticed. mypy finds this kind without running
// anything. Only errors that mean "this will crash" are taken: names, attributes and arguments that do not exist.
const FATAL_CODES = /^snippet\.py:(\d+): error: (.*?)\s+\[(syntax|name-defined|attr-defined|call-arg)\]$/m;
const TIMEOUT_MS = 20_000;

// The first such error as a line of a traceback, null when there is none, undefined when the check could not be made.
export async function staticError(code: string): Promise<string | null | undefined> {
  const dir = await makeRunDir();
  try {
    await fs.writeFile(path.join(dir, "snippet.py"), code, "utf-8");
    const run = isolatedPython(
      ["-m", "mypy", "--no-incremental", "--ignore-missing-imports", "--follow-imports=silent", "--show-error-codes", "snippet.py"],
      dir,
      true
    );
    const output = await new Promise<{ text: string; status: number | null }>((resolve) => {
      const child = spawn(run.command, run.args, { cwd: dir, env: run.env, timeout: TIMEOUT_MS });
      let text = "";
      child.stdout.setEncoding("utf8").on("data", (chunk) => (text += chunk));
      child.on("close", (status) => resolve({ text, status }));
      child.on("error", () => resolve({ text: "", status: null }));
    });
    // mypy exits 0 (clean) or 1 (found something); anything else means it did not do its work (not installed, killed).
    // 1 = errors found; 2 = a blocking error such as a syntax error (mypy stops before checking anything else).
    if (output.status !== 0 && !((output.status === 1 || output.status === 2) && /error:/.test(output.text))) return undefined;
    const found = FATAL_CODES.exec(output.text);
    return found ? `Line ${found[1]}: ${found[3] === "syntax" ? "SyntaxError" : "Error"}: ${found[2]}` : null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
