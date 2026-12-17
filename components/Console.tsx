"use client";

import Spinner from "./Spinner";

export interface RunOutcome {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
}

export default function Console({ result, running }: { result: RunOutcome | null; running: boolean }) {
  return (
    <div
      style={{
        background: "#111",
        color: "#ddd",
        fontFamily: "monospace",
        fontSize: 14,
        padding: 12,
        borderRadius: 8,
        minHeight: 100,
        whiteSpace: "pre-wrap",
      }}
    >
      {running && <Spinner label="Running..." />}
      {!running && !result && <div style={{ color: "#666" }}>Program output will appear here.</div>}
      {!running && result && (
        <>
          {result.stdout && <div>{result.stdout}</div>}
          {result.stderr && <div style={{ color: "#f77" }}>{result.stderr}</div>}
          <div style={{ color: "#666", marginTop: 8 }}>
            exit code: {result.exitCode ?? "—"}
            {result.timedOut ? " (execution time exceeded)" : ""}
          </div>
        </>
      )}
    </div>
  );
}
