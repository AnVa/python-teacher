import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { logEvent } from "./activity-log";
import { PYTHON_BIN } from "./python-env";
import { isolationKind, makeRunDir, needsNetwork } from "./python-isolation";
import { ALLOWLISTED_IMPORT_TO_PACKAGE, describeNotice, ensureDependencies, extractMissingModule, installPackage } from "./python-packages";
import { spawnSandboxed } from "./python-sandbox";
import { OUTPUT_LIMIT_NOTICE } from "./python-session";
import { staticError } from "./python-static-check";
import { WINDOW_IMPORT_RE } from "./utils/window-code";

export interface RunResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  // Set when the code was deliberately not run (see notRunReason); callers see it as a run without a verdict (timedOut).
  skipped?: boolean;
  // Set when the code was not run but a static check found nothing wrong with it (programs that open a window).
  checkedStatically?: boolean;
}

const RUN_TIMEOUT_MS = 10_000;
const MAX_OUTPUT_CHARS = 20_000;

function truncate(text: string): string {
  return text.length > MAX_OUTPUT_CHARS ? text.slice(0, MAX_OUTPUT_CHARS) + "\n... (output truncated)" : text;
}

// Windows can't open in a background run (the program would crash), and it would be a surprise if they could.

function notRun(reason: string): RunResult {
  return { stdout: "", stderr: `[Not run: ${reason}]`, exitCode: null, timedOut: true, durationMs: 0, skipped: true };
}

// runPythonCode runs code nobody asked to run at that moment (the model's examples and answers, checked in the
// background, or the model's own tool), so it needs the sandbox. What the student starts by hand goes through
// lib/python-session.ts. Code that must not be run here gets its result without running; null means "run it".
async function resultWithoutRunning(code: string): Promise<RunResult | null> {
  if (isolationKind() === "none") return notRun("no sandbox is available, so code is not run automatically");
  if (!WINDOW_IMPORT_RE.test(code)) return null;
  const error = await staticError(code);
  // A certain mistake counts as a failed run, so that the example is repaired.
  if (error) return { stdout: "", stderr: error, exitCode: 1, timedOut: false, durationMs: 0 };
  return { ...notRun("the program opens a window"), checkedStatically: error === null };
}

// `stdin` — text fed to the program's input() calls (each value on its own line); without it input() waits until
// the timeout, as before.
export async function runPythonCode(code: string, stdin?: string): Promise<RunResult> {
  const decided = await resultWithoutRunning(code);
  if (decided) return decided;
  // Install what the code imports up front (reported in the Terminal), then run once.
  for (const notice of await ensureDependencies(code)) {
    logEvent(describeNotice(notice), notice.kind === "installed" ? "success" : "error");
  }
  const first = await runOnce(code, stdin);

  // The Libraries curriculum (scripts/curriculum-data.ts) is set up with all its packages pre-installed
  // in the project venv (see README.md's setup steps) — this is a safety net for the cases that slip
  // through that anyway: a fresh venv that missed a step, or a package genuinely not pre-installed. Only
  // ever installs from the fixed allowlist (see python-packages.ts) — never whatever the code happened to
  // import — and only ever retries ONCE, so a persistently broken import can't loop.
  if (first.exitCode !== 0 && !first.timedOut) {
    const missing = extractMissingModule(first.stderr);
    const packageName =
      missing && Object.hasOwn(ALLOWLISTED_IMPORT_TO_PACKAGE, missing) ? ALLOWLISTED_IMPORT_TO_PACKAGE[missing] : undefined;
    if (packageName) {
      logEvent(`run_python: '${missing}' not installed — installing '${packageName}' (allowlisted)...`);
      const install = await installPackage(packageName);
      if (install.ok) {
        logEvent(`run_python: installed '${packageName}', retrying the code`, "success");
        return runOnce(code, stdin);
      }
      logEvent(`run_python: failed to install '${packageName}' — ${install.output}`, "error");
    }
  }

  return first;
}

// Code that failed only because there is no internet is not broken: like code that was not run, it gets no verdict,
// so the checks neither "repair" it nor judge by it.
function withoutNetworkVerdict(result: RunResult): RunResult {
  if (result.exitCode === 0 || !needsNetwork(result.stderr)) return result;
  return { ...result, stderr: "[Not verified: the program needs the internet]", exitCode: null, timedOut: true, skipped: true };
}

async function runOnce(code: string, stdin?: string): Promise<RunResult> {
  const dir = await makeRunDir();
  const filePath = path.join(dir, "snippet.py");
  await writeFile(filePath, code, "utf-8");

  const start = Date.now();
  const result = await new Promise<RunResult>((resolve) => {
    const run = spawnSandboxed(filePath, { cwd: dir, headless: true, cpuSeconds: Math.ceil(RUN_TIMEOUT_MS / 1000) + 1 });
    const child = run.child;
    // If the sandboxed process exits/is killed (e.g. the resource-limit watchdog in lib/python-sandbox.ts)
    // before this write finishes, writing to its now-closed pipe throws EPIPE on `child.stdin` — its own
    // Writable stream, with its own "error" event separate from the ChildProcess's — which an unhandled
    // listener turns into an uncaught exception that crashes the whole Node process (the same real crash
    // confirmed live for lib/python-syntax.ts's identical pattern). The real result for this call always
    // comes from the "close" handler below regardless, so swallowing this is safe.
    child.stdin.on("error", () => {});
    if (stdin !== undefined) child.stdin.end(stdin);
    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      run.stop();
    }, RUN_TIMEOUT_MS);

    // Same cap as lib/python-session.ts: an infinite print loop must not buffer hundreds of MB for the
    // full 10s timeout — stop it as soon as the output limit is reached.
    let outputCapped = false;
    const collect = (append: (t: string) => void) => (chunk: Buffer) => {
      if (outputCapped) return;
      append(chunk.toString());
      if (stdout.length + stderr.length > MAX_OUTPUT_CHARS) {
        outputCapped = true;
        // Reported as timedOut: like a real timeout, it's a program that would never finish on its own (the
        // auto-check in lib/verify-lesson.ts must leave such an example alone — a theory example can show an
        // infinite loop ON PURPOSE — instead of "repairing" it as broken code).
        timedOut = true;
        stderr += `\n[${OUTPUT_LIMIT_NOTICE}]`;
        run.stop();
      }
    };
    child.stdout.on(
      "data",
      collect((t) => (stdout += t))
    );
    child.stderr.on(
      "data",
      collect((t) => (stderr += t))
    );

    child.on("close", (exitCode) => {
      clearTimeout(timer);
      // Memory/process-count limit hit (see lib/python-sandbox.ts) — reported like a timeout, for the same
      // reason as the output cap above: a runaway program, not a broken example to "repair".
      const limit = run.limitNotice();
      if (limit) {
        timedOut = true;
        outputCapped = true; // suppresses the generic "time exceeded" note below
        stderr += `\n[${limit}]`;
      }
      resolve({
        stdout: truncate(stdout),
        stderr: truncate(stderr) + (timedOut && !outputCapped ? "\n\n[Execution time exceeded (10s), process stopped]" : ""),
        exitCode,
        timedOut,
        durationMs: Date.now() - start,
      });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({
        stdout,
        stderr: stderr + `\n[Failed to launch ${PYTHON_BIN}: ${err.message}]`,
        exitCode: null,
        timedOut: false,
        durationMs: Date.now() - start,
      });
    });
  });

  await rm(dir, { recursive: true, force: true });
  return withoutNetworkVerdict(result);
}
