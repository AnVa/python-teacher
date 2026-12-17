"use client";

import { useRef, useState } from "react";
import { t } from "@/lib/i18n";
import CodeEditor from "./CodeEditor";
import InteractiveConsole, { type InteractiveConsoleHandle } from "./InteractiveConsole";
import Spinner from "./Spinner";

interface RunnableCodeBlockProps {
  code: string;
  language?: string;
}

// A code example in theory/chat is editable (not just static highlighting) — the student may want to
// experiment, change values, and see what changes, not just read a ready-made output. The "Run" button
// runs the editor's CURRENT content, not the example's original text.
export default function RunnableCodeBlock({ code, language = "English" }: RunnableCodeBlockProps) {
  const [value, setValue] = useState(code);
  const consoleRef = useRef<InteractiveConsoleHandle>(null);
  const [running, setRunning] = useState(false);
  const [ran, setRan] = useState(false);

  async function handleRun() {
    setRan(true);
    setRunning(true);
    await consoleRef.current?.run(value);
    setRunning(false);
  }

  return (
    <div style={{ margin: "0 0 1em" }}>
      <CodeEditor value={value} onChange={setValue} autoHeight={{ min: 60, max: 1000 }} />
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 8 }}>
        <button type="button" onClick={handleRun} disabled={running} style={{ padding: "6px 14px", fontSize: 14 }}>
          {running ? <Spinner label={t("running", language)} /> : t("runButton", language)}
        </button>
        {value !== code && (
          <button type="button" onClick={() => setValue(code)} disabled={running} style={{ padding: "6px 14px", fontSize: 14 }}>
            {t("resetOriginal", language)}
          </button>
        )}
      </div>
      {/* The terminal is ALWAYS mounted (otherwise consoleRef.current is still null on the first click —
          React doesn't get to mount the component before handleRun's synchronous continuation runs, so
          the run would only work on the second click), and hidden BEFORE the first run via CSS rather than
          conditional rendering — that way the ref stays valid from the start, but an empty block doesn't
          clutter the view prematurely. */}
      <div style={{ marginTop: 8, display: ran ? "block" : "none" }}>
        <InteractiveConsole ref={consoleRef} language={language} />
      </div>
    </div>
  );
}
