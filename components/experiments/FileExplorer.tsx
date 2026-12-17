"use client";

import { type ReactNode, useState } from "react";
import { isValidName, MAX_NAME_LENGTH } from "@/lib/experiments/names";
import { baseName, joinPath, parentOf, visibleEntries } from "@/lib/experiments/paths";
import type { FileEntry } from "@/lib/experiments/types";
import { t, type UiStringKey } from "@/lib/i18n";

interface Props {
  entries: FileEntry[];
  openPath: string | null;
  error: UiStringKey | null;
  language: string;
  onOpen: (path: string) => void;
  onCreate: (path: string, kind: FileEntry["kind"]) => Promise<boolean>;
  onRename: (from: string, to: string) => Promise<boolean>;
  onDelete: (path: string) => void;
}

// The name being typed: of a new entry in `folder`, or a new name for `path`.
type Draft = { action: "create"; kind: FileEntry["kind"]; folder: string } | { action: "rename"; path: string };

const INDENT = 14;
const indentOf = (path: string) => 8 + (path.split("/").length - 1) * INDENT;

interface NameInputProps {
  initial: string;
  label: string;
  indent: number;
  onSubmit: (name: string) => void;
  onCancel: () => void;
}

function NameInput({ initial, label, indent, onSubmit, onCancel }: NameInputProps) {
  const [name, setName] = useState(initial);
  return (
    <input
      className="pt-text-input pt-file-name-input"
      style={{ marginLeft: indent }}
      aria-label={label}
      value={name}
      maxLength={MAX_NAME_LENGTH}
      onChange={(e) => setName(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onSubmit(name.trim());
        if (e.key === "Escape") onCancel();
      }}
      onBlur={onCancel}
      // biome-ignore lint/a11y/noAutofocus: appears when the student asks to type a name
      autoFocus
    />
  );
}

// The tree of files. New files and folders go into the folder clicked last.
export default function FileExplorer({ entries, openPath, error, language, onOpen, onCreate, onRename, onDelete }: Props) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [folder, setFolder] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [nameError, setNameError] = useState(false);

  const targetFolder = entries.some((e) => e.kind === "folder" && e.path === folder) ? folder : "";
  const shownError = nameError ? "invalidName" : error;

  function toggle(path: string) {
    const next = new Set(collapsed);
    // The first click on an open folder that is not the chosen one only chooses it.
    if (next.has(path)) next.delete(path);
    else if (folder === path) next.add(path);
    setCollapsed(next);
    setFolder(path);
  }

  function startDraft(next: Draft | null) {
    setNameError(false);
    setDraft(next);
  }

  function startCreating(kind: FileEntry["kind"]) {
    setCollapsed(new Set([...collapsed].filter((path) => path !== targetFolder)));
    startDraft({ action: "create", kind, folder: targetFolder });
  }

  async function submitDraft(name: string) {
    if (!draft) return;
    if (!isValidName(name)) return setNameError(true);
    const done =
      draft.action === "create"
        ? await onCreate(joinPath(draft.folder, name), draft.kind)
        : name === baseName(draft.path) || (await onRename(draft.path, joinPath(parentOf(draft.path), name)));
    if (done) startDraft(null);
  }

  function confirmDelete(path: string) {
    if (window.confirm(`${path}: ${t("confirmDelete", language)}`)) onDelete(path);
  }

  const nameInput = (initial: string, label: UiStringKey, indent: number) => (
    <NameInput initial={initial} label={t(label, language)} indent={indent} onSubmit={submitDraft} onCancel={() => startDraft(null)} />
  );
  const creating = draft?.action === "create" ? draft : null;
  const createInput = creating && (
    <li>{nameInput("", creating.kind === "file" ? "newFile" : "newFolder", indentOf(joinPath(creating.folder, "x")))}</li>
  );

  const row = (entry: FileEntry): ReactNode => {
    const isFolder = entry.kind === "folder";
    const selected = isFolder ? entry.path === targetFolder : entry.path === openPath;
    return (
      <div className="pt-file-row" data-selected={selected || undefined}>
        <button
          type="button"
          className="pt-file-name"
          style={{ paddingLeft: indentOf(entry.path) }}
          title={entry.path}
          aria-expanded={isFolder ? !collapsed.has(entry.path) : undefined}
          aria-current={!isFolder && selected ? "true" : undefined}
          onClick={() => {
            if (isFolder) return toggle(entry.path);
            setFolder(parentOf(entry.path));
            onOpen(entry.path);
          }}
        >
          <span aria-hidden="true">{isFolder ? (collapsed.has(entry.path) ? "▸ 📁 " : "▾ 📂 ") : "📄 "}</span>
          {baseName(entry.path)}
        </button>
        <button
          type="button"
          className="pt-file-action"
          onClick={() => startDraft({ action: "rename", path: entry.path })}
          aria-label={`${t("renameAction", language)}: ${entry.path}`}
          title={t("renameAction", language)}
        >
          ✎
        </button>
        <button
          type="button"
          className="pt-file-action"
          onClick={() => confirmDelete(entry.path)}
          aria-label={`${t("deleteAction", language)}: ${entry.path}`}
          title={t("deleteAction", language)}
        >
          ✕
        </button>
      </div>
    );
  };

  return (
    <nav aria-label={t("filesTitle", language)} className="pt-file-explorer">
      <div className="pt-file-toolbar">
        {/* Clicking the title chooses the experiment's own folder again. */}
        <button type="button" className="pt-file-root" onClick={() => setFolder("")}>
          {t("filesTitle", language)}
        </button>
        <button type="button" onClick={() => startCreating("file")} aria-label={t("newFile", language)} title={t("newFile", language)}>
          +📄
        </button>
        <button
          type="button"
          onClick={() => startCreating("folder")}
          aria-label={t("newFolder", language)}
          title={t("newFolder", language)}
        >
          +📁
        </button>
      </div>
      {shownError && (
        <p role="alert" className="pt-file-error">
          {t(shownError, language)}
        </p>
      )}
      <ul>
        {creating?.folder === "" && createInput}
        {visibleEntries(entries, collapsed).map((entry) => (
          <li key={entry.path}>
            {draft?.action === "rename" && draft.path === entry.path
              ? nameInput(baseName(entry.path), "renameAction", indentOf(entry.path))
              : row(entry)}
            {creating?.folder === entry.path && <ul>{createInput}</ul>}
          </li>
        ))}
      </ul>
    </nav>
  );
}
