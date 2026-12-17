import { type ChildProcessWithoutNullStreams, execFile, spawn } from "node:child_process";
import { isolatedPython } from "./isolation";

// Resource limits for the Python the app runs (model-generated examples, the student's own code): guards against the
// "silly code takes the machine down" cases. Access to files and the network is limited separately, by the sandbox in
// python-isolation.ts. Covers:
//  - CPU time: RLIMIT_CPU, set by a tiny bootstrap that then exec()s the real script (limits survive exec, and
//    the student's tracebacks stay clean — no wrapper frames).
//  - File size: RLIMIT_FSIZE, so a runaway write can't fill the disk.
//  - Memory and process count: a Node-side watchdog polls the process GROUP's total RSS / process count and
//    kills the whole group past the limit. Done here rather than with RLIMIT_AS/RLIMIT_NPROC: macOS doesn't
//    enforce RLIMIT_AS, RLIMIT_AS also counts virtual address space (numpy/torch reserve far more than they
//    use), and RLIMIT_NPROC counts ALL of the user's processes, not just this run's.
//  - Child processes: the script runs in its own process group (detached), and stopping it kills the whole
//    group — before, killing the parent left any fork()/multiprocessing/subprocess children running.

const MEMORY_LIMIT_MB = 1536; // enough for importing numpy/pandas/torch, far below "swap the machine to death"
const MAX_PROCESSES = 16;
const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024;
const WATCHDOG_INTERVAL_MS = 250;

export const MEMORY_LIMIT_NOTICE = `Memory limit exceeded (${MEMORY_LIMIT_MB} MB) — the program was stopped`;
export const PROCESS_LIMIT_NOTICE = `Too many processes (more than ${MAX_PROCESSES}) — the program was stopped`;

const BOOTSTRAP = [
  "import os, sys, resource",
  "def lim(r, v):",
  "    try: resource.setrlimit(r, (v, v))",
  "    except (ValueError, OSError): pass",
  "lim(resource.RLIMIT_CPU, int(sys.argv[1]))",
  `lim(resource.RLIMIT_FSIZE, ${MAX_FILE_SIZE_BYTES})`,
  "os.execv(sys.executable, [sys.executable] + sys.argv[2:])",
].join("\n");

export interface SandboxedRun {
  child: ChildProcessWithoutNullStreams;
  // Kills the whole process group (the script and anything it spawned).
  stop: () => void;
  // Set once the watchdog stopped the run for exceeding a limit (one of the *_NOTICE strings).
  limitNotice: () => string | null;
}

export function spawnSandboxed(
  scriptPath: string,
  opts: { cwd: string; tempDir?: string; cpuSeconds: number; unbuffered?: boolean; headless?: boolean }
): SandboxedRun {
  const args = ["-c", BOOTSTRAP, String(opts.cpuSeconds), ...(opts.unbuffered ? ["-u"] : []), scriptPath];
  const run = isolatedPython(args, opts.cwd, opts.headless, opts.tempDir);
  const child = spawn(run.command, run.args, { cwd: opts.cwd, env: run.env, detached: true });
  let notice: string | null = null;
  let exited = false;

  const stop = () => {
    if (child.pid === undefined) return;
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // group already gone
    }
  };

  const timer = setInterval(() => {
    if (exited || child.pid === undefined) return;
    const pgid = child.pid;
    execFile("ps", ["-A", "-o", "pgid=,rss="], (err, out) => {
      if (err || exited) return;
      let rssKb = 0;
      let count = 0;
      for (const line of out.split("\n")) {
        const [g, rss] = line.trim().split(/\s+/);
        if (Number(g) === pgid) {
          count++;
          rssKb += Number(rss) || 0;
        }
      }
      if (rssKb > MEMORY_LIMIT_MB * 1024) notice = MEMORY_LIMIT_NOTICE;
      else if (count > MAX_PROCESSES) notice = PROCESS_LIMIT_NOTICE;
      if (notice) stop();
    });
  }, WATCHDOG_INTERVAL_MS);

  child.on("close", () => {
    exited = true;
    clearInterval(timer);
    stop(); // reap anything the script left running in the background
  });
  child.on("error", () => {
    exited = true;
    clearInterval(timer);
  });

  return { child, stop, limitNotice: () => notice };
}
