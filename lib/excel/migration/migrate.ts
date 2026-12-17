import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { allTopics } from "@/scripts/curriculum-data";
import { logEvent } from "../../logging/activity-log";
import { atomicWriteWorkbook, userProgressPath, withFileLock } from "../io";
import { META_FIELD_DEFAULTS, TOPIC_COLUMN_DEFS, TOPIC_SHEETS } from "../schema";
import { listUsers } from "../users";
import { normalizeLayout, workbookFingerprint } from "./layout";
import { renumberTopicIds } from "./renumber";
import { applySchemaSteps, CURRENT_SCHEMA_VERSION, readSchemaVersion, SCHEMA_STEPS } from "./steps";
import type { SchemaMigrationResult } from "./types";

// 1. Columns: if the header row (row 1) is missing a header, add it. We check the header CELL's actual content, NOT sheet.columnCount
// — exceljs derives columnCount from the widest DATA row, not the header, so if any row already got a value in the new column
// (e.g. CoveredAspects was already written for a topic currently being studied, before the first migration run), columnCount can
// equal the target column count even with an empty header — a real case caught while testing on a live profile. Existing row data
// is never touched.
function ensureColumns(workbook: ExcelJS.Workbook, result: SchemaMigrationResult): boolean {
  let changed = false;
  for (const sheetName of TOPIC_SHEETS) {
    const sheet = workbook.getWorksheet(sheetName);
    if (!sheet) continue;
    TOPIC_COLUMN_DEFS.forEach((def, i) => {
      const cell = sheet.getRow(1).getCell(i + 1);
      if (!cell.value) {
        cell.value = def.header;
        cell.font = { bold: true };
        sheet.getColumn(i + 1).width = def.width;
        result.addedColumns++;
        changed = true;
      }
      // Retroactively applies wrapText to columns in already-existing user files created before this styling existed — see
      // applyColumnWrapping()'s own comment for why (long content used to overflow past the fixed column width instead of
      // wrapping within it). Idempotent: skipped once already set.
      if (def.wrap && sheet.getColumn(i + 1).alignment?.wrapText !== true) {
        sheet.getColumn(i + 1).alignment = { wrapText: true, vertical: "top" };
        result.wrappedColumns++;
        changed = true;
      }
    });
  }
  return changed;
}

type CurriculumTopic = (typeof allTopics)[number];

function newTopicRow(t: CurriculumTopic): (string | number)[] {
  return [
    t.id,
    t.category,
    t.topic,
    t.subtopic,
    t.level,
    t.prerequisites.join(", "),
    t.officialDocsUrl,
    "not_started",
    0,
    0,
    "",
    "",
    "",
    t.priority,
    "",
    "",
    "",
  ];
}

// Overwrites the descriptive fields of an existing row when they differ from the curriculum; true when something changed.
function syncDescriptiveFields(row: ExcelJS.Row, t: CurriculumTopic): boolean {
  const fields: [number, string | number][] = [
    [2, t.category],
    [3, t.topic],
    [4, t.subtopic],
    [5, t.level],
    [6, t.prerequisites.join(", ")],
    [7, t.officialDocsUrl],
    [14, t.priority],
  ];
  let changed = false;
  for (const [col, value] of fields) {
    if (String(row.getCell(col).value ?? "") === String(value)) continue;
    row.getCell(col).value = value;
    changed = true;
  }
  return changed;
}

// 2. Topics: add the ones missing (a new ID in curriculum-data.ts that the user doesn't have yet) and sync the descriptive fields of
// already-existing topics (category/name/subtopic/level/prerequisites/docs link/priority — none of this is ever edited by the
// student or the agent at runtime, so it's safe to overwrite on mismatch, e.g. after fixing a typo in a subtopic). The student's own
// progress (status/score/attempts/difficulties/coveredAspects) is never touched.
function syncTopics(workbook: ExcelJS.Workbook, result: SchemaMigrationResult): boolean {
  let changed = false;
  for (const sheetName of TOPIC_SHEETS) {
    const sheet = workbook.getWorksheet(sheetName);
    if (!sheet) continue;
    const prefix = sheetName === "Topics" ? "PY-" : "LIB-";
    const existingRows = new Map<string, ExcelJS.Row>();
    sheet.eachRow((row, rowNumber) => {
      const id = String(row.getCell(1).value ?? "");
      if (rowNumber > 1 && id) existingRows.set(id, row);
    });
    for (const t of allTopics.filter((topic) => topic.id.startsWith(prefix))) {
      const row = existingRows.get(t.id);
      if (!row) {
        sheet.addRow(newTopicRow(t));
        result.addedTopics.push(t.id);
        changed = true;
      } else if (syncDescriptiveFields(row, t)) {
        result.updatedTopics.push(t.id);
        changed = true;
      }
    }
  }
  return changed;
}

// 3. Meta: add missing fields (matched by name, not row number) with their default value — e.g. a new base profile field that didn't
// exist when this file was created.
function addMissingMetaFields(workbook: ExcelJS.Workbook, result: SchemaMigrationResult): boolean {
  const meta = workbook.getWorksheet("Meta");
  if (!meta) return false;
  const existing = new Set<string>();
  meta.eachRow((row, rowNumber) => {
    const field = String(row.getCell(1).value ?? "");
    if (rowNumber > 1 && field) existing.add(field);
  });
  const missing = META_FIELD_DEFAULTS.filter((def) => !existing.has(def.field));
  for (const def of missing) {
    meta.addRow([def.field, def.value]);
    result.addedMetaFields.push(def.field);
  }
  return missing.length > 0;
}

// 3b. One-off data steps (see steps.ts): a copy of the file is kept before the first one, since users' files are not in git.
// True when the file's version was brought up to date.
function runDataSteps(workbook: ExcelJS.Workbook, filePath: string, slug: string): boolean {
  const from = readSchemaVersion(workbook);
  if (from >= CURRENT_SCHEMA_VERSION) return false;
  const backup = `${filePath}.bak-v${from}`;
  // A copy only when a step will really change data; stamping the version alone needs none.
  if (SCHEMA_STEPS.some((s) => s.version > from) && !fs.existsSync(backup)) fs.copyFileSync(filePath, backup);
  const ran = applySchemaSteps(workbook);
  if (ran.length > 0) {
    logEvent(`migrateUserSchema(${slug}): data steps applied — ${ran.join("; ")} (backup: ${path.basename(backup)})`, "success");
  }
  return true;
}

export async function migrateUserSchema(slug: string): Promise<SchemaMigrationResult> {
  const filePath = userProgressPath(slug);
  const result: SchemaMigrationResult = {
    addedTopics: [],
    updatedTopics: [],
    addedMetaFields: [],
    addedColumns: 0,
    wrappedColumns: 0,
    removedTopics: [],
    keptUnknownTopics: [],
    layoutChanged: false,
  };

  await withFileLock(filePath, async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const before = workbookFingerprint(workbook);
    let changed = ensureColumns(workbook, result);
    // 1b. Topics whose ID changed in the curriculum (renumbered to follow the learning order): matched by category + title, so the
    // student's progress moves with the topic. Idempotent. Must run before step 2, which matches rows by ID.
    if (renumberTopicIds(workbook) > 0) changed = true;
    if (syncTopics(workbook, result)) changed = true;
    if (addMissingMetaFields(workbook, result)) changed = true;
    if (runDataSteps(workbook, filePath, slug)) changed = true;
    // 4. Layout: bring the file to the master's structure (see normalizeLayout) — columns, row order, widths, validations and frozen
    // headers, and drop topics that aren't in the curriculum only when they hold no progress.
    normalizeLayout(workbook, result);
    result.layoutChanged = workbookFingerprint(workbook) !== before;
    if (changed || result.layoutChanged) await atomicWriteWorkbook(workbook, filePath);
  });
  return result;
}

// Called once at server startup (see instrumentation.ts) — runs migrateUserSchema() over every existing
// profile. Each profile is independent (withFileLock inside migrateUserSchema already serializes writes
// to that specific user's file) — an error on one profile must not stop migration of the rest.
export async function migrateAllUsers(): Promise<void> {
  const slugs = await listUsers();
  for (const slug of slugs) {
    try {
      const result = await migrateUserSchema(slug);
      const total =
        result.addedTopics.length +
        result.updatedTopics.length +
        result.addedMetaFields.length +
        result.addedColumns +
        result.wrappedColumns +
        result.removedTopics.length +
        (result.layoutChanged ? 1 : 0);
      if (total === 0 && result.keptUnknownTopics.length === 0) continue;
      const summary =
        `migrateUserSchema(${slug}): +${result.addedTopics.length} new topics, ` +
        `${result.updatedTopics.length} updated, -${result.removedTopics.length} unused removed, ` +
        `+${result.addedMetaFields.length} meta fields, +${result.addedColumns} columns, ` +
        `+${result.wrappedColumns} wrapped columns` +
        (result.layoutChanged ? ", layout matched to master" : "") +
        (result.addedTopics.length > 0 ? ` — new: ${result.addedTopics.join(", ")}` : "") +
        (result.removedTopics.length > 0 ? ` — removed: ${result.removedTopics.join(", ")}` : "") +
        (result.keptUnknownTopics.length > 0
          ? ` — kept (not in curriculum, has progress — review manually): ${result.keptUnknownTopics.join(", ")}`
          : "");
      // console.log is a reliable channel regardless of which module context the call runs in (see
      // instrumentation.ts); logEvent is a best-effort attempt to also show the same thing in the
      // "Terminal" panel.
      console.log(`[schema migration] ${summary}`);
      logEvent(summary, "success");
    } catch (err) {
      const msg = `migrateUserSchema(${slug}): error — ${err instanceof Error ? err.message : String(err)}`;
      console.error(`[schema migration] ${msg}`);
      logEvent(msg, "error");
    }
  }
}
