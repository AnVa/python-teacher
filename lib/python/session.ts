import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { shared } from "../utils/shared-state";
import { PYTHON_BIN } from "./env";
import { makeRunDir, sandboxHint } from "./isolation";
import { spawnSandboxed } from "./sandbox";

// Interactive execution of the student's code: the plain runPythonCode (lib/python/runner.ts) doesn't
// work for programs that call input() — the process just hangs waiting for input that will never come,
// and times out. Here the process stays alive, streams stdout/stderr as it's produced (python3 -u — no
// buffering, otherwise print() wouldn't arrive until the script finishes), and the student can write to
// its stdin via a separate request — almost like a real terminal.

export interface SessionEvent {
  type: "stdout" | "stderr" | "exit";
  data?: string;
  exitCode?: number | null;
  timedOut?: boolean;
}

interface Session {
  id: string;
  child: ChildProcessWithoutNullStreams;
  stop: () => void;
  emitter: EventEmitter;
  stdout: string;
  stderr: string;
  exited: boolean;
  exitCode: number | null;
  timedOut: boolean;
}

const MAX_OUTPUT_CHARS = 20_000;
export const OUTPUT_LIMIT_NOTICE = "Too much output (more than 20,000 characters) — probably an infinite loop, so the program was stopped";
const MAX_RUNTIME_MS = 3 * 60_000; // generous for interactive input, but not unbounded
// A program of one's own can be a game or a window one works with for a while.
const MAX_PROJECT_RUNTIME_MS = 30 * 60_000;
// A program nobody watches any more (the page was closed) is stopped; the pause lets a page reconnect.
const ABANDONED_MS = 5000;
const KEEP_AFTER_EXIT_MS = 5 * 60_000; // give a lagging client time to read the final result

const sessions = shared("python-sessions", () => new Map<string, Session>());

function truncate(text: string): string {
  return text.length > MAX_OUTPUT_CHARS ? text.slice(0, MAX_OUTPUT_CHARS) + "\n... (output truncated)" : text;
}

// A script that stays where it is, in a folder with other files it uses (an experiment).
export interface ProjectProgram {
  projectDir: string;
  scriptPath: string;
}

// A piece of code gets a folder of its own, removed after the run; a project keeps its folder and only its temporary files are removed.
async function placeProgram(program: string | ProjectProgram, tempDir: string): Promise<ProjectProgram> {
  if (typeof program !== "string") return program;
  const scriptPath = path.join(tempDir, "snippet.py");
  await writeFile(scriptPath, program, "utf-8");
  return { projectDir: tempDir, scriptPath };
}

export async function createSession(program: string | ProjectProgram): Promise<string> {
  const tempDir = await makeRunDir();
  const { projectDir, scriptPath } = await placeProgram(program, tempDir);
  const maxRuntimeMs = typeof program === "string" ? MAX_RUNTIME_MS : MAX_PROJECT_RUNTIME_MS;

  const id = randomUUID();
  const run = spawnSandboxed(scriptPath, { cwd: projectDir, tempDir, unbuffered: true, cpuSeconds: Math.ceil(maxRuntimeMs / 1000) });
  const child = run.child;
  const emitter = new EventEmitter();
  emitter.setMaxListeners(20);

  const session: Session = { id, child, stop: run.stop, emitter, stdout: "", stderr: "", exited: false, exitCode: null, timedOut: false };
  sessions.set(id, session);

  const timer = setTimeout(() => {
    session.timedOut = true;
    run.stop();
  }, maxRuntimeMs);

  // An infinite loop with a print() inside (a real lesson example: `while i < 5: print(i)` with the
  // increment deliberately left out) writes millions of lines a second: without a cap the session buffered
  // all of it in memory for up to MAX_RUNTIME_MS and the browser appended every chunk to the console until
  // the tab froze. Past MAX_OUTPUT_CHARS the process is killed and a clear notice is sent instead.
  let outputCapped = false;
  const forward = (kind: "stdout" | "stderr", chunk: string) => {
    if (outputCapped) return;
    let text = chunk;
    const room = MAX_OUTPUT_CHARS - (session.stdout.length + session.stderr.length);
    if (text.length >= room) {
      text = text.slice(0, Math.max(0, room));
      outputCapped = true;
    }
    session[kind] += text;
    if (text) emitter.emit("event", { type: kind, data: text } satisfies SessionEvent);
    if (outputCapped) {
      const notice = `\n[${OUTPUT_LIMIT_NOTICE}]\n`;
      session.stderr += notice;
      emitter.emit("event", { type: "stderr", data: notice } satisfies SessionEvent);
      run.stop();
    }
  };
  // Decoded as a stream: a letter of two or more bytes can be split between two chunks.
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => forward("stdout", chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => forward("stderr", chunk));

  const finish = (exitCode: number | null) => {
    clearTimeout(timer);
    const limit = run.limitNotice(); // memory/process-count watchdog, see lib/python/sandbox.ts
    if (limit) {
      const notice = `\n[${limit}]\n`;
      session.stderr += notice;
      emitter.emit("event", { type: "stderr", data: notice } satisfies SessionEvent);
    }
    const hint = exitCode === 0 ? null : sandboxHint(session.stderr);
    if (hint) {
      session.stderr += `\n[${hint}]\n`;
      emitter.emit("event", { type: "stderr", data: `\n[${hint}]\n` } satisfies SessionEvent);
    }
    session.exited = true;
    session.exitCode = exitCode;
    emitter.emit("event", { type: "exit", exitCode, timedOut: session.timedOut } satisfies SessionEvent);
    rm(tempDir, { recursive: true, force: true }).catch(() => {});
    setTimeout(() => sessions.delete(id), KEEP_AFTER_EXIT_MS);
  };

  child.on("close", (code) => finish(code));
  child.on("error", (err) => {
    session.stderr += `\n[Failed to launch ${PYTHON_BIN}: ${err.message}]`;
    finish(null);
  });
  // `child.stdin` is its own Writable stream with its own "error" event — the `session.exited` guard in
  // writeInput() below narrows the window but can't close it completely (the process can exit between
  // that check and the write completing), and the try/catch there only catches a SYNCHRONOUS throw, not
  // this kind of asynchronously-emitted EPIPE. Same crash class already confirmed live and fixed for
  // lib/python/runner.ts/lib/python/syntax.ts's near-identical patterns.
  child.stdin.on("error", () => {});

  return id;
}

// The console's "Stop" button — e.g. an infinite loop with no output at all, which no output cap catches.
export function stopSession(id: string): boolean {
  const session = sessions.get(id);
  if (!session || session.exited) return false;
  session.stop();
  return true;
}

export function writeInput(id: string, text: string): boolean {
  const session = sessions.get(id);
  if (!session || session.exited) return false;
  try {
    session.child.stdin.write(text.endsWith("\n") ? text : text + "\n");
    return true;
  } catch {
    return false;
  }
}

export function subscribe(id: string, callback: (event: SessionEvent) => void): (() => void) | null {
  const session = sessions.get(id);
  if (!session) return null;
  session.emitter.on("event", callback);
  return () => {
    session.emitter.off("event", callback);
    setTimeout(() => {
      if (session.emitter.listenerCount("event") === 0) stopSession(id);
    }, ABANDONED_MS).unref();
  };
}

export interface SessionSnapshot {
  stdout: string;
  stderr: string;
  exited: boolean;
  exitCode: number | null;
  timedOut: boolean;
}

export function getSnapshot(id: string): SessionSnapshot | null {
  const session = sessions.get(id);
  if (!session) return null;
  return {
    stdout: truncate(session.stdout),
    stderr: truncate(session.stderr),
    exited: session.exited,
    exitCode: session.exitCode,
    timedOut: session.timedOut,
  };
}
