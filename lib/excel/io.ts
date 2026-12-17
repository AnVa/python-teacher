import crypto from "node:crypto";
import fsp from "node:fs/promises";
import nodePath from "node:path";
import type ExcelJS from "exceljs";
import { shared } from "@/lib/utils/shared-state";

// A real case of a corrupted .xlsx was found (a ZIP with no central directory — a sure sign of a write
// interrupted midway). exceljs.writeFile() rewrites the whole file; if two requests concurrently read-
// modify-write the same file (e.g. a progress update and a session-log entry back to back, or the
// dev server is killed exactly during a write), this exact kind of corruption can happen. Two independent
// layers of protection:
// 1) withFileLock — serializes operations on the same file within this Node process, so two writes never
//    overlap in time.
// 2) atomicWriteWorkbook — writes to a temp file and rename()s it over the real one: rename is atomic on
//    POSIX filesystems, so even a process crash mid-write never touches the existing file (only the
//    unused temp file is affected).
// Shared by all copies of this module (see shared-state.ts): with a lock of its own in each route two requests could overwrite each other.
const fileLocks = shared("file-locks", () => new Map<string, Promise<unknown>>());

export async function withFileLock<T>(filePath: string, fn: () => Promise<T>): Promise<T> {
  const previous = fileLocks.get(filePath) ?? Promise.resolve();
  const run = previous.catch(() => {}).then(fn);
  fileLocks.set(
    filePath,
    run.catch(() => {})
  );
  return run;
}

export async function atomicWriteWorkbook(workbook: ExcelJS.Workbook, filePath: string): Promise<void> {
  const tmpPath = nodePath.join(nodePath.dirname(filePath), `.${nodePath.basename(filePath)}.tmp-${crypto.randomUUID()}`);
  await workbook.xlsx.writeFile(tmpPath);
  await fsp.rename(tmpPath, filePath);
}

export const DATA_DIR = nodePath.join(process.cwd(), "data");

export const TEMPLATE_PATH = nodePath.join(DATA_DIR, "templates", "master_topics.xlsx");

export const USERS_DIR = nodePath.join(DATA_DIR, "users");

export function userSlugValid(slug: string): boolean {
  return /^[a-z0-9-]{1,64}$/.test(slug);
}

export function userProgressPath(slug: string): string {
  // The one place a name from a request becomes a path.
  if (!userSlugValid(slug)) throw new Error("Invalid profile name");
  return nodePath.join(USERS_DIR, slug, "progress.xlsx");
}
