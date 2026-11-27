"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { OPENS_WINDOW_RE } from "@/lib/utils/window-code";
import type { RunOutcome } from "./Console";

export interface InteractiveConsoleHandle {
  // `inputs` — values typed automatically, one per input() call, as the program asks for them (see
  // /api/sample-inputs); anything beyond them is still typed by hand in the input line.
  run: (code: string, options?: { inputs?: string[] }) => Promise<RunOutcome>;
}

interface InteractiveConsoleProps {
  language?: string;
}

interface Line {
  kind: "stdout" | "stderr" | "input" | "notice";
  text: string;
}

// A real terminal-like widget: the code can call input() and wait for the student's response mid-run — a
// plain one-shot request/response doesn't work for that (the process just hangs and times out). Here the
// process on the server stays alive (see lib/python-session.ts), output streams over SSE, and the input
// line at the bottom sends text to the running process's stdin until it finishes.
const InteractiveConsole = forwardRef<InteractiveConsoleHandle, InteractiveConsoleProps>(function InteractiveConsole(
  { language = "English" },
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
    run(code: string, options?: { inputs?: string[] }) {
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
        setAcceptsInput(/\binput\s*\(|sys\.stdin|fileinput/.test(code));
        bufferRef.current = { stdout: "", stderr: "" };
        const windowProgram = OPENS_WINDOW_RE.test(code);
        setOpensWindow(windowProgram);
        stoppedRef.current = false;
        setRunning(true);

        fetch("/api/py-session/start", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code }),
        })
          .then((res) => res.json())
          .then((data: { runId?: string; error?: string; notices?: string[] }) => {
            if (!data.runId) {
              setRunning(false);
              resolve({ stdout: "", stderr: data.error ?? "Could not run the code", exitCode: null, timedOut: false });
              return;
            }
            runIdRef.current = data.runId;
            scheduleAutoInput();
            const notices = data.notices;
            if (notices && notices.length > 0) {
              setLines((prev) => [...prev, ...notices.map((text) => ({ kind: "notice" as const, text: `${text}\n` }))]);
            }
            const source = new EventSource(`/api/py-session/stream?runId=${data.runId}`);
            let settled = false;
            const settle = (outcome: RunOutcome) => {
              // Without this guard, source.onerror could fire AFTER an "exit" already handled (e.g. the
              // browser closes the connection for its own reasons right after the stream ends) and call
              // resolve a second time — the Promise would just ignore it, and closing an already-closed
              // EventSource is safe, but a double setRunning write/extra resolve is a source of confusion.
              if (settled) return;
              settled = true;
              if (autoTimer) clearTimeout(autoTimer);
              clearTimeout(longTimer);
              setRunning(false);
              runIdRef.current = null;
              source.close();
              resolve(outcome);
            };
            source.onmessage = (event) => {
              try {
                const parsed = JSON.parse(event.data) as {
                  type: "stdout" | "stderr" | "exit";
                  data?: string;
                  exitCode?: number | null;
                  timedOut?: boolean;
                };
                if ((parsed.type === "stdout" || parsed.type === "stderr") && parsed.data) {
                  const kind = parsed.type;
                  const text = parsed.data;
                  bufferRef.current[kind] += text;
                  // Append to the previous span when it's the same stream — a chatty program sends many
                  // small chunks, and one <span> per chunk made the console sluggish.
                  setLines((prev) => {
                    const last = prev[prev.length - 1];
                    if (last && last.kind === kind) return [...prev.slice(0, -1), { kind, text: last.text + text }];
                    return [...prev, { kind, text }];
                  });
                  scheduleAutoInput();
                } else if (parsed.type === "exit") {
                  // A window program that was stopped (or left open until the time limit) without an error has done its
                  // work: that is how such a program ends, not a failure of the code.
                  const endedByUser = stoppedRef.current || !!parsed.timedOut;
                  if (windowProgram && endedByUser && !bufferRef.current.stderr.includes("Traceback")) {
                    settle({ stdout: bufferRef.current.stdout, stderr: bufferRef.current.stderr, exitCode: 0, timedOut: false });
                    return;
                  }
                  settle({
                    stdout: bufferRef.current.stdout,
                    stderr: bufferRef.current.stderr + (parsed.timedOut ? "\n\n[Execution time exceeded, process stopped]" : ""),
                    exitCode: parsed.exitCode ?? null,
                    timedOut: !!parsed.timedOut,
                  });
                }
              } catch {
                // ignore malformed events
              }
            };
            source.onerror = () => {
              settle({
                stdout: bufferRef.current.stdout,
                stderr: bufferRef.current.stderr + "\n[Connection to the process was interrupted]",
                exitCode: null,
                timedOut: false,
              });
            };
          })
          .catch((err: unknown) => {
            // Without this catch, a failure right at start (a network hiccup, a cold route compile in dev
            // mode, etc.) would leave the promise hanging FOREVER — the "Running..."/"Checking..." button
            // would spin indefinitely with no error in the console at all. This was apparently exactly
            // what caused the impression of "often doesn't work on the first try": the observer simply
            // couldn't tell "hung" from "running slowly", and a second click (once the route was already
            // warmed up) would work right away.
            const msg = err instanceof Error ? err.message : String(err);
            clearTimeout(longTimer);
            setRunning(false);
            resolve({ stdout: "", stderr: `Could not run the code: ${msg}`, exitCode: null, timedOut: false });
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
    if (!runIdRef.current) return;
    stoppedRef.current = true;
    fetch("/api/py-session/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runId: runIdRef.current }),
    }).catch(() => {});
  }

  function sendInput(text: string) {
    if (!runIdRef.current) return;
    setLines((prev) => [...prev, { kind: "input", text }]);
    fetch("/api/py-session/input", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ runId: runIdRef.current, text }),
    }).catch(() => {});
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
        borderRadius: 8,
        minHeight: 100,
        maxHeight: 320,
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
      {running && !acceptsInput && runningLong && (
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
          <button type="button" onClick={stopRun} style={{ padding: "2px 10px", fontSize: 13 }}>
            {t("stopButton", language)}
          </button>
        </div>
      )}
    </div>
  );
});

export default InteractiveConsole;
