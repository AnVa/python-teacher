"use client";

import Editor, { loader, type OnMount } from "@monaco-editor/react";
import { useEffect, useState } from "react";

// The editor's files come from this app (see scripts/copy-editor.mjs), not from the loader's default CDN.
loader.config({ paths: { vs: "/monaco/vs" } });

interface CodeEditorProps {
  value: string;
  onChange: (value: string) => void;
  height?: string;
  // Size the editor to its actual rendered content instead of a fixed height, clamped to [min, max] px.
  // Estimating from the line count wasn't reliable: the real line height depends on the font size, and
  // wordWrap turns one long line into several visual ones — the estimate came out short and the last line
  // was cut in half. Monaco's own getContentHeight() accounts for both.
  autoHeight?: { min: number; max: number };
  // Monaco's name of the language.
  codeLanguage?: string;
  // Takes the whole height of its parent, without a frame of its own.
  fill?: boolean;
  // A line to underline in red, with the message shown on hover.
  problem?: { line: number; message: string } | null;
}

type Mounted = { editor: Parameters<OnMount>[0]; monaco: Parameters<OnMount>[1] };

const MARKER_OWNER = "python-teacher";

function underline({ editor, monaco }: Mounted, problem: CodeEditorProps["problem"]) {
  const model = editor.getModel();
  if (!model) return;
  const line = problem && Math.min(problem.line, model.getLineCount());
  const markers = line
    ? [
        {
          severity: monaco.MarkerSeverity.Error,
          message: problem.message,
          startLineNumber: line,
          endLineNumber: line,
          startColumn: model.getLineFirstNonWhitespaceColumn(line) || 1,
          endColumn: model.getLineMaxColumn(line),
        },
      ]
    : [];
  monaco.editor.setModelMarkers(model, MARKER_OWNER, markers);
}

export default function CodeEditor({
  value,
  onChange,
  height = "260px",
  autoHeight,
  codeLanguage = "python",
  fill,
  problem,
}: CodeEditorProps) {
  const [contentHeight, setContentHeight] = useState<number | null>(null);

  const [mounted, setMounted] = useState<Mounted | null>(null);

  useEffect(() => {
    if (mounted && problem !== undefined) underline(mounted, problem);
  }, [mounted, problem]);

  const handleMount: OnMount = (editor, monaco) => {
    setMounted({ editor, monaco });
    if (!autoHeight) return;
    const update = () => setContentHeight(editor.getContentHeight());
    editor.onDidContentSizeChange(update);
    update();
  };

  const resolvedHeight = fill
    ? "100%"
    : autoHeight
      ? `${Math.min(autoHeight.max, Math.max(autoHeight.min, contentHeight ?? autoHeight.min))}px`
      : height;

  return (
    <div style={fill ? { height: "100%" } : { border: "1px solid var(--border-color)", borderRadius: 8, overflow: "hidden" }}>
      <Editor
        height={resolvedHeight}
        language={codeLanguage}
        theme="vs-dark"
        value={value}
        onChange={(v) => onChange(v ?? "")}
        onMount={handleMount}
        options={{
          fontSize: 15,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          wordWrap: "on",
          padding: { top: 8, bottom: 8 },
          // By default Monaco captures the mouse wheel entirely, even when the editor itself has nothing
          // to scroll (all the code fits within its height) — this made page scrolling "stick" when
          // hovering over a code block. false hands scrolling back to the page when the editor has no
          // overflow of its own.
          scrollbar: { alwaysConsumeMouseWheel: false },
        }}
      />
    </div>
  );
}
