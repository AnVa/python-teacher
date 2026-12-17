import { ExperimentRequestError, errorCodeOf } from "./client";
import type { ReplyPart } from "./file-changes";

export type ChangeStatus = "applied" | "unchanged" | "conflict" | "cut-off" | "failed" | "undone";

// A change of a file that the chat wrote, with what is needed to show it and to take it back.
export interface FileChange {
  path: string;
  // null — the file did not exist.
  before: string | null;
  after: string;
  status: ChangeStatus;
}

export interface ChangeableFiles {
  read: (path: string) => Promise<string>;
  write: (path: string, content: string) => Promise<unknown>;
  remove: (path: string) => Promise<unknown>;
}

export async function readIfExists(files: ChangeableFiles, path: string): Promise<string | null> {
  try {
    return await files.read(path);
  } catch (err) {
    if (errorCodeOf(err) === "not-found") return null;
    throw err;
  }
}

export async function writeChange(files: ChangeableFiles, change: FileChange): Promise<FileChange> {
  try {
    const before = await readIfExists(files, change.path);
    if (before === change.after) return { ...change, before, status: "unchanged" };
    await files.write(change.path, change.after);
    return { ...change, before, status: "applied" };
  } catch {
    return { ...change, status: "failed" };
  }
}

// Saves the file changes of a finished reply. A file the student edited while the model was writing is left alone: the model did not see that text.
export async function applyReplyChanges(
  parts: ReplyPart[],
  files: ChangeableFiles,
  editedMeanwhile: (path: string) => boolean
): Promise<FileChange[]> {
  const changes: FileChange[] = [];
  for (const part of parts) {
    if (part.kind !== "change") continue;
    const change: FileChange = { path: part.path, before: null, after: part.content, status: "cut-off" };
    if (!part.complete) changes.push(change);
    else if (editedMeanwhile(part.path)) {
      const before = await readIfExists(files, part.path).catch(() => null);
      changes.push({ ...change, before, status: "conflict" });
    } else changes.push(await writeChange(files, change));
  }
  return changes;
}

export async function undoChange(files: ChangeableFiles, change: FileChange): Promise<FileChange> {
  try {
    if (change.before === null) await removeIfExists(files, change.path);
    else await files.write(change.path, change.before);
    return { ...change, status: "undone" };
  } catch {
    return change;
  }
}

async function removeIfExists(files: ChangeableFiles, path: string): Promise<void> {
  await files.remove(path).catch((err) => {
    if (!(err instanceof ExperimentRequestError && err.code === "not-found")) throw err;
  });
}
