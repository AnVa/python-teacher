import fs from "node:fs";
import fsp from "node:fs/promises";
import nodePath from "node:path";
import ExcelJS from "exceljs";
import { atomicWriteWorkbook, TEMPLATE_PATH, USERS_DIR, userProgressPath, userSlugValid, withFileLock } from "./io";
import { META, readMeta, writeMeta } from "./meta";

export async function listUsers(): Promise<string[]> {
  await fsp.mkdir(USERS_DIR, { recursive: true });
  const entries = await fsp.readdir(USERS_DIR, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .filter((slug) => userSlugValid(slug) && fs.existsSync(userProgressPath(slug)));
}

export interface UserProfile {
  slug: string;
  name: string;
  createdAt: string;
  lastSessionAt: string;
}

export async function listUserProfiles(): Promise<UserProfile[]> {
  const slugs = await listUsers();
  const profiles: UserProfile[] = [];
  for (const slug of slugs) {
    try {
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.readFile(userProgressPath(slug));
      const name = readMeta(workbook, META.name) || slug;
      const createdAt = readMeta(workbook, META.createdAt);
      const lastSessionAt = readMeta(workbook, META.lastSession);
      profiles.push({ slug, name, createdAt, lastSessionAt });
    } catch {
      profiles.push({ slug, name: slug, createdAt: "", lastSessionAt: "" });
    }
  }

  // Recently-active learners first, then those who never came back (sorted by creation date, newest on top).
  return profiles.sort((a, b) => {
    if (a.lastSessionAt && b.lastSessionAt) return b.lastSessionAt.localeCompare(a.lastSessionAt);
    if (a.lastSessionAt) return -1;
    if (b.lastSessionAt) return 1;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

// Reads the per-profile teaching language (see META_FIELD_DEFAULTS "Learning language"). The system
// prompt itself is authored in English (see lib/langchain/agent.ts), but the model is instructed to
// respond to the student in whatever language this returns — English by default, or whatever the student
// picked at signup (see the language selector on the home page).
export async function getUserLanguage(slug: string): Promise<string> {
  try {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(userProgressPath(slug));
    return readMeta(workbook, META.learningLanguage) || "English";
  } catch {
    return "English";
  }
}

// Called every time a user resumes learning (clicking a profile on the home screen) — records the moment
// in Excel so profiles can be sorted by recent activity.
// `currentTopicId`, when given, is also stored (Meta "Current topic (ID)") — "Resume learning" reopens it, and it
// travels with the Excel file to another computer.
export async function touchLastSession(slug: string, currentTopicId?: string): Promise<void> {
  const filePath = userProgressPath(slug);
  await withFileLock(filePath, async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    writeMeta(workbook, META.lastSession, new Date().toISOString());
    if (currentTopicId) writeMeta(workbook, META.currentTopic, currentTopicId);
    await atomicWriteWorkbook(workbook, filePath);
  });
}

// The topic the student last had open ("" when none was recorded yet).
export async function getCurrentTopicId(slug: string): Promise<string> {
  try {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(userProgressPath(slug));
    return readMeta(workbook, META.currentTopic);
  } catch {
    return "";
  }
}

export async function createUser(slug: string, displayName: string, learningLanguage?: string): Promise<void> {
  if (!userSlugValid(slug)) throw new Error("Invalid profile name");
  const userDir = nodePath.join(USERS_DIR, slug);
  await fsp.mkdir(userDir, { recursive: true });
  const dest = userProgressPath(slug);
  // Used to be a separate fs.existsSync(dest) check before copyFile — a classic TOCTOU window: two
  // near-simultaneous requests to create the same slug (a double click, two tabs) could both pass the
  // "file doesn't exist yet" check and both start copying. COPYFILE_EXCL makes the check and the creation
  // a single atomic OS-level operation — the second call reliably fails with EEXIST instead of silently
  // overwriting/redoing the first one's work.
  try {
    await fsp.copyFile(TEMPLATE_PATH, dest, fs.constants.COPYFILE_EXCL);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") throw new Error("Profile already exists");
    throw err;
  }

  await withFileLock(dest, async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(dest);
    writeMeta(workbook, META.name, displayName);
    writeMeta(workbook, META.createdAt, new Date().toISOString().slice(0, 10));
    if (learningLanguage) writeMeta(workbook, META.learningLanguage, learningLanguage);
    await atomicWriteWorkbook(workbook, dest);
  });
}
