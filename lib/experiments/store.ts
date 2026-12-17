import fs from "node:fs/promises";
import path from "node:path";
import { USERS_DIR, userProgressPath, userSlugValid } from "@/lib/excel";
import { isValidName, sameName } from "./names";
import type { ExperimentErrorCode, ExperimentInfo, FileEntry } from "./types";

// The student's experiments: data/users/<user>/experiments/<experiment>/, ordinary folders with ordinary files.
// Programs run inside these folders and can leave anything there, so a symbolic link is never followed: it could point to any file of the computer.

export const MAX_FILE_BYTES = 200_000;
const MAX_ENTRIES = 500;
const MAX_DEPTH = 8;
const EXPERIMENTS_FOLDER = "experiments";
const IGNORED_FOLDERS = new Set(["__pycache__", "node_modules"]);
const FIRST_FILE = "main.py";
const FIRST_FILE_CONTENT = 'print("Hello!")\n';

export class ExperimentError extends Error {
  constructor(public code: ExperimentErrorCode) {
    super(code);
  }
}

const errorCode = (err: unknown) => (err as NodeJS.ErrnoException).code;

async function experimentsDir(user: string): Promise<string> {
  if (!userSlugValid(user)) throw new ExperimentError("not-found");
  await fs.access(userProgressPath(user)).catch(() => {
    throw new ExperimentError("not-found");
  });
  return path.join(USERS_DIR, user, EXPERIMENTS_FOLDER);
}

async function isRealFolder(dir: string): Promise<boolean> {
  return fs.lstat(dir).then(
    (stat) => stat.isDirectory(),
    () => false
  );
}

async function existingNames(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isDirectory() && isValidName(e.name)).map((e) => e.name);
}

export async function listExperiments(user: string): Promise<ExperimentInfo[]> {
  const dir = await experimentsDir(user);
  const infos = await Promise.all(
    (await existingNames(dir)).map(async (name) => ({ name, changedAt: await lastChange(path.join(dir, name)) }))
  );
  return infos.sort((a, b) => b.changedAt.localeCompare(a.changedAt));
}

// A folder's own time does not change when a file in it is edited, so the files count too (the top level is enough for a list).
async function lastChange(dir: string): Promise<string> {
  const names = await fs.readdir(dir).catch(() => []);
  const stats = await Promise.all([dir, ...names.map((n) => path.join(dir, n))].map((p) => fs.lstat(p).catch(() => null)));
  return new Date(Math.max(0, ...stats.map((s) => s?.mtimeMs ?? 0))).toISOString();
}

export async function createExperiment(user: string, name: string): Promise<void> {
  if (!isValidName(name)) throw new ExperimentError("invalid-name");
  const dir = await experimentsDir(user);
  await fs.mkdir(dir, { recursive: true });
  if ((await existingNames(dir)).some((existing) => sameName(existing, name))) throw new ExperimentError("exists");
  // Not recursive: of two requests at the same moment one fails.
  await fs.mkdir(path.join(dir, name)).catch((err) => {
    throw errorCode(err) === "EEXIST" ? new ExperimentError("exists") : err;
  });
  await fs.writeFile(path.join(dir, name, FIRST_FILE), FIRST_FILE_CONTENT, "utf-8");
}

export async function experimentDir(user: string, name: string): Promise<string> {
  if (!isValidName(name)) throw new ExperimentError("invalid-name");
  const dir = path.join(await experimentsDir(user), name);
  if (!(await isRealFolder(dir))) throw new ExperimentError("not-found");
  return dir;
}

export async function deleteExperiment(user: string, name: string): Promise<void> {
  await fs.rm(await experimentDir(user, name), { recursive: true });
}

// The full path of a file or folder of the experiment. Every part must be a valid name, which rules out "..", and no existing part may be a link.
async function resolveInside(root: string, relative: string): Promise<string> {
  const parts = relative.split("/");
  if (parts.length > MAX_DEPTH || !parts.every(isValidName)) throw new ExperimentError("invalid-name");
  let current = root;
  for (const part of parts) {
    current = path.join(current, part);
    const stat = await fs.lstat(current).catch(() => null);
    if (stat?.isSymbolicLink()) throw new ExperimentError("not-found");
  }
  return current;
}

async function locate(user: string, experiment: string, relative: string): Promise<string> {
  return resolveInside(await experimentDir(user, experiment), relative);
}

// Folders before files, each in alphabetical order; a folder is followed by its content.
export async function listFiles(user: string, experiment: string): Promise<FileEntry[]> {
  const root = await experimentDir(user, experiment);
  const found: FileEntry[] = [];
  const visit = async (relative: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH) return;
    const entries = (await fs.readdir(path.join(root, relative), { withFileTypes: true }))
      .filter((e) => isValidName(e.name) && (e.isFile() || (e.isDirectory() && !IGNORED_FOLDERS.has(e.name))))
      .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (found.length >= MAX_ENTRIES) return;
      const entryPath = relative ? `${relative}/${entry.name}` : entry.name;
      found.push({ path: entryPath, kind: entry.isDirectory() ? "folder" : "file" });
      if (entry.isDirectory()) await visit(entryPath, depth + 1);
    }
  };
  await visit("", 1);
  return found;
}

export async function readExperimentFile(user: string, experiment: string, relative: string): Promise<string> {
  const file = await locate(user, experiment, relative);
  const stat = await fs.lstat(file).catch(() => null);
  if (!stat?.isFile()) throw new ExperimentError("not-found");
  if (stat.size > MAX_FILE_BYTES) throw new ExperimentError("too-large");
  const bytes = await fs.readFile(/* turbopackIgnore: true */ file);
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!text.includes("\0")) return text;
  } catch {
    // a picture, an archive...
  }
  throw new ExperimentError("not-text");
}

export async function createEntry(user: string, experiment: string, entry: FileEntry): Promise<void> {
  const target = await locate(user, experiment, entry.path);
  const siblings = await fs.readdir(path.dirname(target)).catch(() => {
    throw new ExperimentError("not-found");
  });
  if (siblings.some((name) => sameName(name, path.basename(target)))) throw new ExperimentError("exists");
  if (entry.kind === "folder") await fs.mkdir(target);
  else await fs.writeFile(target, "", { flag: "wx" });
}

export async function writeExperimentFile(user: string, experiment: string, relative: string, content: string): Promise<void> {
  if (Buffer.byteLength(content) > MAX_FILE_BYTES) throw new ExperimentError("too-large");
  const file = await locate(user, experiment, relative);
  const stat = await fs.lstat(file).catch(() => null);
  if (stat && !stat.isFile()) throw new ExperimentError("exists");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, content, "utf-8");
}

export async function renameEntry(user: string, experiment: string, from: string, to: string): Promise<void> {
  const source = await locate(user, experiment, from);
  const target = await locate(user, experiment, to);
  const [before, occupied] = await Promise.all([source, target].map((p) => fs.lstat(p).catch(() => null)));
  // The same file under both names: only the case changed, on macOS or Windows.
  if (occupied && occupied.ino !== before?.ino) throw new ExperimentError("exists");
  await fs.rename(source, target).catch((err) => {
    throw errorCode(err) === "ENOENT" ? new ExperimentError("not-found") : err;
  });
}

export async function deleteEntry(user: string, experiment: string, relative: string): Promise<void> {
  await fs.rm(await locate(user, experiment, relative), { recursive: true }).catch((err) => {
    throw errorCode(err) === "ENOENT" ? new ExperimentError("not-found") : err;
  });
}

// What a run needs: the folder the program works in and the script to start.
export async function locateProgram(user: string, experiment: string, script: string): Promise<{ projectDir: string; scriptPath: string }> {
  const projectDir = await experimentDir(user, experiment);
  const scriptPath = await resolveInside(projectDir, script);
  const stat = await fs.lstat(scriptPath).catch(() => null);
  if (!stat?.isFile()) throw new ExperimentError("not-found");
  return { projectDir, scriptPath };
}
