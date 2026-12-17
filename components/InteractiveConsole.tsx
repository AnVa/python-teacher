"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { ProgramRequest } from "@/lib/experiments/types";
import { t } from "@/lib/i18n";
import { OPENS_WINDOW_RE } from "@/lib/utils/window-code";
import type { RunOutcome } from "./Console";

export interface InteractiveConsoleHandle {
  // `inputs` — values typed automatically, one per input() call, as the program asks for them (see
  // /api/sample-inputs); anything beyond them is still typed by hand in the input line.
  // `experiment` — the code is a script of an experiment and runs in its folder.
  run: (code: string, options?: RunOptions) => Promise<RunOutcome>;
  stop: () => void;
}

export interface RunOptions {
  inputs?: string[];
  experiment?: ProgramRequest;
}

interface InteractiveConsoleProps {
  language?: string;
  // Part of a window: takes the whole height of its parent instead of growing with the output, and the window has the Stop button.
  fill?: boolean;
}

interface Line {
  kind: "stdout" | "stderr" | "input" | "notice";
  text: string;
}

interface SessionMessage {
  type: "stdout" | "stderr" | "exit";
  data?: string;
  exitCode?: number | null;
  timedOut?: boolean;
}

type Buffer = { stdout: string; stderr: string };

const READS_INPUT_RE = /\binput\s*\(|sys\.stdin|fileinput/;

// Appends to the previous span when it is the same stream — a chatty program sends many small chunks, and one <span> per chunk made
// the console sluggish.
function appendOutput(lines: Line[], kind: "stdout" | "stderr", text: string): Line[] {
  const last = lines[lines.length - 1];
  if (last && last.kind === kind) return [...lines.slice(0, -1), { kind, text: last.text + text }];
  return [...lines, { kind, text }];
}

// How a program ended. A window program that was stopped (or left open until the time limit) without an error has done its work: that
// is how such a program ends, not a failure of the code.
function outcomeFromExit(msg: SessionMessage, buffer: Buffer, windowProgram: boolean, stoppedByUser: boolean): RunOutcome {
  const endedByUser = stoppedByUser || !!msg.timedOut;
  if (windowProgram && endedByUser && !buffer.stderr.includes("Traceback")) {
    return { stdout: buffer.stdout, stderr: buffer.stderr, exitCode: 0, timedOut: false };
  }
  return {
    stdout: buffer.stdout,
    stderr: buffer.stderr + (msg.timedOut ? "\n\n[Execution time exceeded, process stopped]" : ""),
    exitCode: msg.exitCode ?? null,
    timedOut: !!msg.timedOut,
  };
}

const failed = (stderr: string): RunOutcome => ({ stdout: "", stderr, exitCode: null, timedOut: false });

const postJson = (url: string, body: unknown) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// Starts the program on the server. Without this catch, a failure right at start (a network hiccup, a cold route compile in dev mode,
// etc.) would leave the promise hanging FOREVER — the "Running..." button would spin with no error at all, and nobody could tell
// "hung" from "running slowly".
async function startProgram(
  code: string,
  experiment?: ProgramRequest
): Promise<{ runId: string; notices: string[]; code: string } | { error: string }> {
  try {
    const data = (await (await postJson("/api/py-session/start", experiment ? { experiment } : { code })).json()) as {
      runId?: string;
      error?: string;
      notices?: string[];
      code?: string;
    };
    return data.runId
      ? { runId: data.runId, notices: data.notices ?? [], code: data.code ?? code }
      : { error: data.error ?? "Could not run the code" };
  } catch (err) {
    return { error: `Could not run the code: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function openStream(
  runId: string,
  on: { output: (kind: "stdout" | "stderr", text: string) => void; exit: (msg: SessionMessage) => void; error: () => void }
) {
  const source = new EventSource(`/api/py-session/stream?runId=${runId}`);
  source.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data) as SessionMessage;
      if ((msg.type === "stdout" || msg.type === "stderr") && msg.data) on.output(msg.type, msg.data);
      else if (msg.type === "exit") on.exit(msg);
    } catch {
      // ignore malformed events
    }
  };
  source.onerror = on.error;
  return source;
}

// A real terminal-like widget: the code can call input() and wait for the student's response mid-run — a
// plain one-shot request/response doesn't work for that (the process just hangs and times out). Here the
// process on the server stays alive (see lib/python/session.ts), output streams over SSE, and the input
// line at the bottom sends text to the running process's stdin until it finishes.
const InteractiveConsole = forwardRef<InteractiveConsoleHandle, InteractiveConsoleProps>(function InteractiveConsole(
  { language = "English", fill = false },
  ref
) {
  const [lines, setLines] = useState<Line[]>([]);
  const [running, setRunning] = useState(false);
  // The input line is only shown for a program that can ask for input at all — otherwise it just flashed for the
  // second or so a plain program ran.
  const [acceptsInput, setAcceptsInput] = useState(false);
  // A program with no input() only gets a Stop button once it has run noticeably long (a loop that won't end).
  const [runningLong, setRunningLong] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const runIdRef = useRef<string | null>(null);
  // The running program opens a window; `stoppedRef`: the student pressed Stop.
  const [opensWindow, setOpensWindow] = useState(false);
  const stoppedRef = useRef(false);
  const consoleRef = useRef<HTMLDivElement>(null);
  const bufferRef = useRef({ stdout: "", stderr: "" });

  useImperativeHandle(ref, () => ({
    stop: stopRun,
    run(code: string, options?: RunOptions) {
      return new Promise<RunOutcome>((resolve) => {
        const pendingInputs = [...(options?.inputs ?? [])];
        let autoTimer: ReturnType<typeof setTimeout> | null = null;
        // Types the next prepared value once the program has gone quiet (it is waiting on input()).
        const scheduleAutoInput = () => {
          if (autoTimer) clearTimeout(autoTimer);
          if (pendingInputs.length === 0) return;
          autoTimer = setTimeout(() => {
            const next = pendingInputs.shift();
            if (next !== undefined && runIdRef.current) sendInput(next);
            scheduleAutoInput();
          }, 250);
        };
        setLines([]);
        setRunningLong(false);
        const longTimer = setTimeout(() => setRunningLong(true), 1500);
        setAcceptsInput(false);
        setOpensWindow(false);
        bufferRef.current = { stdout: "", stderr: "" };
        stoppedRef.current = false;
        setRunning(true);

        startProgram(code, options?.experiment).then((started) => {
          if ("error" in started) {
            clearTimeout(longTimer);
            setRunning(false);
            resolve(failed(started.error));
            return;
          }
          runIdRef.current = started.runId;
          if (stoppedRef.current) stopRun();
          const windowProgram = OPENS_WINDOW_RE.test(started.code);
          setOpensWindow(windowProgram);
          setAcceptsInput(READS_INPUT_RE.test(started.code));
          scheduleAutoInput();
          if (started.notices.length > 0) {
            setLines((prev) => [...prev, ...started.notices.map((text) => ({ kind: "notice" as const, text: `${text}\n` }))]);
          }
          // Without the guard, onerror could fire AFTER an "exit" already handled (the browser closing the connection right after the
          // stream ends) and resolve a second time.
          let settled = false;
          const settle = (outcome: RunOutcome) => {
            if (settled) return;
            settled = true;
            if (autoTimer) clearTimeout(autoTimer);
            clearTimeout(longTimer);
            setRunning(false);
            runIdRef.current = null;
            source.close();
            resolve(outcome);
          };
          const source = openStream(started.runId, {
            output: (kind, text) => {
              bufferRef.current[kind] += text;
              setLines((prev) => appendOutput(prev, kind, text));
              scheduleAutoInput();
            },
            exit: (msg) => settle(outcomeFromExit(msg, bufferRef.current, windowProgram, stoppedRef.current)),
            error: () =>
              settle({
                stdout: bufferRef.current.stdout,
                stderr: bufferRef.current.stderr + "\n[Connection to the process was interrupted]",
                exitCode: null,
                timedOut: false,
              }),
          });
        });
      });
    },
  }));

  // Scroll the CONSOLE itself, not the page: scrollIntoView also scrolls every scrollable ancestor, so each new
  // output line (and the first click on "Run") jumped the whole lesson page to the console.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the output changes: `lines` is the trigger
  useEffect(() => {
    const el = consoleRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  function stopRun() {
    // Pressed while the program is still being started: it is stopped as soon as it has an id.
    stoppedRef.current = true;
    if (!runIdRef.current) return;
    postJson("/api/py-session/stop", { runId: runIdRef.current }).catch(() => {});
  }

  function sendInput(text: string) {
    if (!runIdRef.current) return;
    setLines((prev) => [...prev, { kind: "input", text }]);
    postJson("/api/py-session/input", { runId: runIdRef.current, text }).catch(() => {});
  }

  function submitInput() {
    if (!inputValue) return;
    sendInput(inputValue);
    setInputValue("");
  }

  return (
    <div
      ref={consoleRef}
      style={{
        background: "#111",
        color: "#ddd",
        fontFamily: "monospace",
        fontSize: 14,
        padding: 12,
        ...(fill ? { height: "100%" } : { borderRadius: 8, minHeight: 100, maxHeight: 320 }),
        overflowY: "auto",
      }}
    >
      {lines.length === 0 && !running && <div style={{ color: "#666" }}>{t("outputPlaceholder", language)}</div>}
      <div style={{ whiteSpace: "pre-wrap" }}>
        {lines.map((l, i) => (
          <span
            key={i}
            style={{
              color: l.kind === "stderr" ? "#f77" : l.kind === "input" ? "#9ad" : l.kind === "notice" ? "#a3a3a3" : "#ddd",
              fontWeight: l.kind === "input" ? 600 : 400,
            }}
          >
            {l.kind === "input" ? `> ${l.text}\n` : l.text}
          </span>
        ))}
      </div>
      {running && opensWindow && <div style={{ marginTop: 8, color: "#a3a3a3" }}>{t("windowHint", language)}</div>}
      {running && !fill && !acceptsInput && runningLong && (
        <div style={{ marginTop: 10, textAlign: "right" }}>
          <button type="button" onClick={stopRun} style={{ padding: "2px 10px", fontSize: 13 }}>
            {t("stopButton", language)}
          </button>
        </div>
      )}
      {running && acceptsInput && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            marginTop: 10,
            padding: "6px 10px",
            borderRadius: 6,
            border: "1px solid var(--accent)",
            background: "rgba(255,255,255,0.05)",
          }}
        >
          <span style={{ color: "var(--accent)", fontWeight: 700 }}>&gt;</span>
          <input
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submitInput();
              }
            }}
            placeholder={t("inputPlaceholder", language)}
            // biome-ignore lint/a11y/noAutofocus: the line appears exactly when the program waits for input
            autoFocus
            style={{
              flex: 1,
              background: "transparent",
              border: "none",
              outline: "none",
              color: "inherit",
              fontFamily: "inherit",
              fontSize: "inherit",
            }}
          />
          {/* Stops a program that won't end on its own (an infinite loop, or one waiting for input). */}
          {!fill && (
            <button type="button" onClick={stopRun} style={{ padding: "2px 10px", fontSize: 13 }}>
              {t("stopButton", language)}
            </button>
          )}
        </div>
      )}
    </div>
  );
});

export default InteractiveConsole;
