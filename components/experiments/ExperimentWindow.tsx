"use client";

import { useEffect, useMemo, useRef } from "react";
import CodeEditor from "@/components/CodeEditor";
import InteractiveConsole from "@/components/InteractiveConsole";
import { useSyntaxProblem } from "@/hooks/useCodeProblem";
import { useExperimentChat } from "@/hooks/useExperimentChat";
import { useExperimentFiles } from "@/hooks/useExperimentFiles";
import { useExperimentRun } from "@/hooks/useExperimentRun";
import { useResizablePane } from "@/hooks/useResizablePane";
import type { SaveState } from "@/lib/experiments/autosave";
import { editorLanguage, scriptToRun } from "@/lib/experiments/paths";
import { crashIn } from "@/lib/experiments/problems";
import { t, type UiStringKey } from "@/lib/i18n";
import CrashActions from "./CrashActions";
import ExperimentChat from "./ExperimentChat";
import FileExplorer from "./FileExplorer";
import Splitter from "./Splitter";

const SAVE_TEXT: Record<SaveState, UiStringKey> = { saved: "savedState", saving: "savingState", failed: "saveFailedState" };

const FILES_PANE = { name: "files", initial: 210, min: 140, maxShare: 0.3, side: "left" } as const;
const CHAT_PANE = { name: "chat", initial: 380, min: 240, maxShare: 0.45, side: "right" } as const;
const CONSOLE_PANE = { name: "console", initial: 240, min: 60, maxShare: 0.85, side: "bottom" } as const;

interface Props {
  userSlug: string;
  name: string;
  language: string;
  minimized: boolean;
  onMinimize: () => void;
  onClose: () => void;
}

// A small code editor over the whole page: files on the left, the code with its console in the middle, the chat on the right.
export default function ExperimentWindow({ userSlug, name, language, minimized, onMinimize, onClose }: Props) {
  const files = useExperimentFiles(userSlug, name);
  const { run, stop, running, failed, lastRun, fileAtRun, consoleRef } = useExperimentRun(userSlug, name, files);
  const chat = useExperimentChat({ user: userSlug, name, language, files, lastRun });
  const script = scriptToRun(files.open?.path ?? null, files.entries);

  const filesPane = useResizablePane(FILES_PANE);
  const chatPane = useResizablePane(CHAT_PANE);
  const consolePane = useResizablePane(CONSOLE_PANE);
  const syntaxProblem = useSyntaxProblem(files.open);
  // Only while the file is as it was in that run: an edit moves the lines.
  const crash = useMemo(
    () => (lastRun && files.open && files.open === fileAtRun ? crashIn(lastRun.stderr, name, files.open.path) : null),
    [lastRun, fileAtRun, files.open, name]
  );

  function askAboutCrash(message: string) {
    if (chatPane.hidden) chatPane.toggle();
    chat.send(message);
  }

  // The page under the window must not scroll.
  useEffect(() => {
    if (minimized) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [minimized]);

  // The keys below work only while the focus is in the window, and the button that opens it is outside.
  const windowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!minimized) windowRef.current?.focus();
  }, [minimized]);

  // On the window itself and before the editor sees the key: the editor would insert a line on Ctrl+Enter.
  function onKeyDownCapture(e: React.KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.key === "Enter" && script) run(script);
    else if (e.key === "s") files.flush();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  return (
    <div
      ref={windowRef}
      role="dialog"
      tabIndex={-1}
      aria-label={name}
      className="pt-experiment-window"
      style={{ display: minimized ? "none" : "flex", outline: "none" }}
      onKeyDownCapture={onKeyDownCapture}
    >
      <header className="pt-window-title">
        <span>🧪 {name}</span>
        <button type="button" onClick={onMinimize} aria-label={t("minimize", language)} title={t("minimize", language)}>
          —
        </button>
        <button type="button" onClick={onClose} aria-label={t("closeWindow", language)} title={t("closeWindow", language)}>
          ✕
        </button>
      </header>
      {/* The outer parts are as wide as the panes under them, so the middle one, with Run at its end, stays above the code. */}
      <div className="pt-window-toolbar">
        <div style={{ width: filesPane.hidden ? undefined : filesPane.size }}>
          <button type="button" onClick={filesPane.toggle} aria-pressed={!filesPane.hidden} title={t("togglePane", language)}>
            📁 {t("filesTitle", language)}
          </button>
        </div>
        <div className="pt-window-toolbar-code">
          <span className="pt-window-path">{script}</span>
          <span role="status" style={{ color: files.saveState === "failed" ? "var(--error)" : "var(--muted)" }}>
            {t(SAVE_TEXT[files.saveState], language)}
          </span>
          {running ? (
            <button type="button" onClick={stop}>
              {t("stopButton", language)}
            </button>
          ) : (
            <button
              type="button"
              className="pt-btn-primary"
              onClick={() => script && run(script)}
              disabled={!script}
              aria-keyshortcuts="Control+Enter"
            >
              {t("runButton", language)}
              <span aria-hidden="true">Ctrl+Enter</span>
            </button>
          )}
        </div>
        <div style={{ width: chatPane.hidden ? undefined : chatPane.size }}>
          <button type="button" onClick={chatPane.toggle} aria-pressed={!chatPane.hidden} title={t("togglePane", language)}>
            💬 {t("chatTitle", language)}
          </button>
        </div>
      </div>
      <div className="pt-window-panes">
        {/* Hidden panes stay mounted: the chat keeps its messages and goes on with its answer. */}
        <div className="pt-window-side" style={{ width: filesPane.size, display: filesPane.hidden ? "none" : undefined }}>
          <FileExplorer
            entries={files.entries}
            openPath={files.open?.path ?? null}
            error={files.error}
            language={language}
            onOpen={files.openFile}
            onCreate={files.create}
            onRename={files.rename}
            onDelete={files.remove}
          />
        </div>
        <Splitter pane={filesPane} label={t("resizeFiles", language)} />
        <main className="pt-window-code">
          <div className="pt-window-editor">
            {files.open ? (
              // A new editor for each file: one that is reused would keep the undo history and the text of the file before.
              <CodeEditor
                key={files.open.path}
                value={files.open.content}
                onChange={files.edit}
                codeLanguage={editorLanguage(files.open.path)}
                problem={syntaxProblem ?? crash}
                fill
              />
            ) : (
              <p style={{ color: "#a3a3a3", padding: 16 }}>{t("openFileHint", language)}</p>
            )}
          </div>
          <Splitter pane={consolePane} label={t("resizeConsole", language)} />
          <div className="pt-window-console" style={{ height: consolePane.size }}>
            <div className="pt-window-output">
              <InteractiveConsole ref={consoleRef} language={language} fill />
            </div>
            {failed && <CrashActions language={language} disabled={chat.sending} onAsk={askAboutCrash} />}
          </div>
        </main>
        <Splitter pane={chatPane} label={t("resizeChat", language)} />
        <aside className="pt-window-side pt-window-chat" style={{ width: chatPane.size, display: chatPane.hidden ? "none" : undefined }}>
          <ExperimentChat chat={chat} language={language} />
        </aside>
      </div>
    </div>
  );
}
