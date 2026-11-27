"use client";

import Editor, { loader, type OnMount } from "@monaco-editor/react";
import { useState } from "react";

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
}

export default function CodeEditor({ value, onChange, height = "260px", autoHeight }: CodeEditorProps) {
  const [contentHeight, setContentHeight] = useState<number | null>(null);

  const handleMount: OnMount = (editor) => {
    if (!autoHeight) return;
    const update = () => setContentHeight(editor.getContentHeight());
    editor.onDidContentSizeChange(update);
    update();
  };

  const resolvedHeight = autoHeight ? `${Math.min(autoHeight.max, Math.max(autoHeight.min, contentHeight ?? autoHeight.min))}px` : height;

  return (
    <div style={{ border: "1px solid var(--border-color)", borderRadius: 8, overflow: "hidden" }}>
      <Editor
        height={resolvedHeight}
        defaultLanguage="python"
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
