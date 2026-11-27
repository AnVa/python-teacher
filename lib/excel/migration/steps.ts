import type ExcelJS from "exceljs";
import { META, readMeta, writeMeta } from "../meta";
import { TOPIC_SHEETS } from "../schema";

// One-off changes to the data of users' progress files, in order. migrateUserSchema (migrate.ts) already keeps the STRUCTURE in line with
// the master template (columns, topics, plan-owned fields); what it cannot do is put a VALUE into a new column or convert what is
// already stored (for example, recompute a score by a new formula). That is what these steps are for.
//
// How to add one: append { version: <last + 1>, description, apply } below. `apply` gets the whole workbook after the columns exist; it must
// be safe to run twice (a profile created from a newer template may be run through an older step) and must touch only what
// it names. The file's version is kept in Meta ("Schema version"); every file is brought up to CURRENT_SCHEMA_VERSION once, in
// order, after a backup copy of the file is made. The master template (scripts/generate-workbook.ts) is written at the current version.
//
// Who owns which cell (so a step knows what it may change):
//  - the PLAN owns ID, Category, Topic, Subtopic, Level, Prerequisites, Docs URL, Priority: overwritten from the curriculum on every start;
//  - the STUDENT owns Status, Score, Attempts, Last reviewed, Difficulties, Revisit topic, Covered/Confirmed aspects, Facet plan, Part scores
//    (the person may also edit them by hand, e.g. mark a topic known): migration never overwrites them, a step may only add to them.
export interface SchemaStep {
  version: number;
  description: string;
  apply: (workbook: ExcelJS.Workbook) => void;
}

// Up to version 1 the app wrote three settings one row above their labels: the language under "Preferred pace", the
// current topic under "Learning language" and the last session under "Current topic (ID)". Such a file is recognised by
// a language where the pace belongs.
function moveShiftedSettings(workbook: ExcelJS.Workbook): void {
  const language = readMeta(workbook, META.pace);
  if (!["English", "Spanish", "Russian"].includes(language)) return;
  const topic = readMeta(workbook, META.learningLanguage);
  const lastSession = readMeta(workbook, META.currentTopic);
  writeMeta(workbook, META.pace, "medium");
  writeMeta(workbook, META.learningLanguage, language);
  // A profile that never opened a topic still holds the template's defaults there.
  writeMeta(workbook, META.currentTopic, /^(PY|LIB)-[A-Z0-9]+-\d+$/.test(topic) ? topic : "");
  writeMeta(workbook, META.lastSession, /^\d{4}-\d{2}-\d{2}T/.test(lastSession) ? lastSession : "");
}

export const SCHEMA_STEPS: SchemaStep[] = [
  { version: 2, description: "profile settings moved next to their labels", apply: moveShiftedSettings },
];

// Version 1 is the format of the first release; steps start at version 2.
export const BASELINE_SCHEMA_VERSION = 1;
export const CURRENT_SCHEMA_VERSION = SCHEMA_STEPS.reduce((max, s) => Math.max(max, s.version), BASELINE_SCHEMA_VERSION);
export const SCHEMA_VERSION_FIELD = "Schema version";

export function readSchemaVersion(workbook: ExcelJS.Workbook): number {
  let version = 0;
  workbook.getWorksheet("Meta")?.eachRow((row, n) => {
    if (n > 1 && String(row.getCell(1).value ?? "") === SCHEMA_VERSION_FIELD) version = Number(row.getCell(2).value) || 0;
  });
  return version;
}

export function writeSchemaVersion(workbook: ExcelJS.Workbook, version: number): void {
  const meta = workbook.getWorksheet("Meta");
  if (!meta) return;
  let found = false;
  meta.eachRow((row, n) => {
    if (n > 1 && String(row.getCell(1).value ?? "") === SCHEMA_VERSION_FIELD) {
      row.getCell(2).value = version;
      found = true;
    }
  });
  if (!found) meta.addRow([SCHEMA_VERSION_FIELD, version]);
}

// Runs the steps above the file's version, in order and stamps the current version; returns the descriptions of the steps that ran.
export function applySchemaSteps(workbook: ExcelJS.Workbook, steps: SchemaStep[] = SCHEMA_STEPS): string[] {
  const from = readSchemaVersion(workbook);
  const pending = steps.filter((s) => s.version > from).sort((a, b) => a.version - b.version);
  for (const step of pending) {
    step.apply(workbook);
    writeSchemaVersion(workbook, step.version);
  }
  if (from < CURRENT_SCHEMA_VERSION) writeSchemaVersion(workbook, CURRENT_SCHEMA_VERSION);
  return pending.map((s) => `v${s.version}: ${s.description}`);
}

// A helper for steps: every topic row of every topic sheet.
export function forEachTopicRow(workbook: ExcelJS.Workbook, fn: (row: ExcelJS.Row, sheetName: string) => void): void {
  for (const sheetName of TOPIC_SHEETS) {
    workbook.getWorksheet(sheetName)?.eachRow((row, n) => {
      if (n > 1 && String(row.getCell(1).value ?? "")) fn(row, sheetName);
    });
  }
}
