import { spawn } from "node:child_process";
import { PYTHON_BIN } from "./env";

// Syntax-only check (compile, nothing runs). On failure returns the compiler's last line ("SyntaxError: ...") so it
// can be shown or fed back to the model. Can't check (interpreter missing) → counts as valid, so nothing is discarded.
// `line` is where the compiler stumbled.
export function checkPythonSyntax(code: string): Promise<{ valid: boolean; error?: string; line?: number }> {
  return new Promise((resolve) => {
    const child = spawn(PYTHON_BIN, ["-c", "import sys; compile(sys.stdin.read(), 'snippet.py', 'exec')"]);
    let stderr = "";
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.on("close", (exitCode) => {
      if (exitCode === 0) return resolve({ valid: true });
      const last = stderr.trim().split("\n").filter(Boolean).pop() ?? "SyntaxError";
      const line = [...stderr.matchAll(/File "snippet\.py", line (\d+)/g)].at(-1)?.[1];
      resolve({ valid: false, error: last, ...(line && { line: Number(line) }) });
    });
    child.on("error", () => resolve({ valid: true }));
    // `child.stdin` is its own Writable stream with its own "error" event, separate from the
    // ChildProcess's own "error" event above — if the process exits/crashes right after spawning (before
    // the stdin write below completes), writing to its now-closed pipe throws EPIPE on `child.stdin`
    // specifically, which an unhandled listener turns into an uncaught exception that crashes the whole
    // Node process (confirmed live: a real `npm run dev` session crashed repeatedly this way). Same
    // "can't check it, so don't block on it" policy as the sibling handler above.
    child.stdin.on("error", () => resolve({ valid: true }));
    child.stdin.end(code);
  });
}

export async function isValidPythonSyntax(code: string): Promise<boolean> {
  return (await checkPythonSyntax(code)).valid;
}
