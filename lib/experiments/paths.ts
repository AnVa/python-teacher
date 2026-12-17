import type { FileEntry } from "./types";

// Plain helpers for the paths of an experiment ("folder/file.py").

export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
export const joinPath = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
export const isInside = (path: string, folder: string) => path === folder || path.startsWith(`${folder}/`);

// Where `path` is after `from` (the file itself or a folder above it) was renamed to `to`.
export const movedPath = (path: string, from: string, to: string) => (isInside(path, from) ? to + path.slice(from.length) : path);

const MAIN_SCRIPT = "main.py";

// What opens first: main.py, or the first file there is.
export function firstFile(entries: FileEntry[]): string | null {
  const files = entries.filter((e) => e.kind === "file").map((e) => e.path);
  return files.find((path) => path === MAIN_SCRIPT) ?? files[0] ?? null;
}

// What Run starts: the open script, or main.py while something else (a text file) is open.
export function scriptToRun(openPath: string | null, entries: FileEntry[]): string | null {
  if (openPath?.endsWith(".py")) return openPath;
  return entries.some((e) => e.kind === "file" && e.path === MAIN_SCRIPT) ? MAIN_SCRIPT : null;
}

// The entries that are not hidden in a collapsed folder.
export const visibleEntries = (entries: FileEntry[], collapsed: ReadonlySet<string>) =>
  entries.filter((e) => ![...collapsed].some((folder) => e.path !== folder && isInside(e.path, folder)));

const EDITOR_LANGUAGES: Record<string, string> = {
  py: "python",
  json: "json",
  md: "markdown",
  html: "html",
  css: "css",
  js: "javascript",
  sql: "sql",
  xml: "xml",
  yaml: "yaml",
  yml: "yaml",
};

export const editorLanguage = (path: string) => EDITOR_LANGUAGES[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "plaintext";
