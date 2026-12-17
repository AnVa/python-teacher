"use client";

import { useMemo } from "react";
import type { ChangeStatus, FileChange } from "@/lib/experiments/apply-changes";
import { compactDiff, type DiffLine } from "@/lib/experiments/file-changes";
import { t, type UiStringKey } from "@/lib/i18n";

const STATUS_TEXT: Record<ChangeStatus, UiStringKey> = {
  applied: "changeApplied",
  unchanged: "changeNone",
  conflict: "changeConflict",
  "cut-off": "changeCutOff",
  failed: "changeFailed",
  undone: "changeUndone",
};

const SIGNS: Record<DiffLine["kind"], string> = { added: "+ ", removed: "- ", same: "  ", gap: "  ⋯" };

const statusText = ({ status, before }: FileChange): UiStringKey =>
  status === "applied" && before === null ? "changeCreated" : STATUS_TEXT[status];

function Diff({ before, after }: { before: string; after: string }) {
  const lines = useMemo(() => compactDiff(before, after), [before, after]);
  return (
    <pre className="pt-diff">
      {lines.map((line, i) => (
        <span key={i} data-kind={line.kind}>
          {`${SIGNS[line.kind]}${line.text}\n`}
        </span>
      ))}
    </pre>
  );
}

interface Props {
  path: string;
  // Missing while the model is still writing the file.
  change?: FileChange;
  language: string;
  onUndo: (change: FileChange) => void;
  onApply: (change: FileChange) => void;
}

// What the chat did to one file: the changed lines, and a button that takes them back.
export default function FileChangeCard({ path, change, language, onUndo, onApply }: Props) {
  const showDiff = change && change.status !== "cut-off" && change.status !== "unchanged";
  const canApply = change?.status === "conflict" || change?.status === "undone" || change?.status === "failed";
  return (
    <div className="pt-file-change">
      <div className="pt-file-change-header">
        <span>
          <strong>{path}</strong> — {t(change ? statusText(change) : "changeWriting", language)}
        </span>
        {change?.status === "applied" && (
          <button type="button" onClick={() => onUndo(change)}>
            ↶ {t("undoAction", language)}
          </button>
        )}
        {change && canApply && (
          <button type="button" onClick={() => onApply(change)}>
            {t("applyAction", language)}
          </button>
        )}
      </div>
      {showDiff && <Diff before={change.before ?? ""} after={change.after} />}
    </div>
  );
}
