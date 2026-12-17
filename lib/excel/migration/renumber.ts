import type ExcelJS from "exceljs";
import { allTopics } from "@/scripts/curriculum-data";
import { logEvent } from "../../logging/activity-log";
import { TOPIC_COLUMN_DEFS, TOPIC_SHEETS } from "../schema";

// Rolls curriculum/schema changes (scripts/curriculum-data.ts, TOPIC_COLUMN_DEFS, META_FIELD_DEFAULTS)
// forward onto one user's already-existing progress file. Called for every profile at server startup (see
// migrateAllUsers() and instrumentation.ts) — new profiles are already created from a copy of the current
// master template (createUser()) and don't need migration, though running it on them again is harmless
// (idempotent, adds/changes nothing).
// Renames rows whose ID differs from the master's ID for the same category + topic title, then rewrites every
// other place that stores a topic ID (Revisit topic, Prerequisites, SessionLog's Topic ID) through the same
// old → new map. Returns the number of renamed rows.
export function renumberTopicIds(workbook: ExcelJS.Workbook): number {
  const idByTitle = new Map(allTopics.map((t) => [`${t.category}|${t.topic}`, t.id]));
  const col = (key: string) => TOPIC_COLUMN_DEFS.findIndex((d) => d.key === key) + 1;
  const [idCol, categoryCol, topicCol, prereqCol, revisitCol] = ["id", "category", "topic", "prerequisitesStr", "recommendedRevisitId"].map(
    col
  );
  const renames = new Map<string, string>();

  for (const sheetName of TOPIC_SHEETS) {
    const sheet = workbook.getWorksheet(sheetName);
    if (!sheet) continue;
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const id = String(row.getCell(idCol).value ?? "");
      const target = idByTitle.get(`${row.getCell(categoryCol).value ?? ""}|${row.getCell(topicCol).value ?? ""}`);
      if (id && target && target !== id) renames.set(id, target);
    });
  }
  if (renames.size === 0) return 0;

  const remap = (text: string) => text.replace(/[A-Z]+-[A-Z]+-\d+/g, (id) => renames.get(id) ?? id);
  for (const sheetName of TOPIC_SHEETS) {
    const sheet = workbook.getWorksheet(sheetName);
    if (!sheet) continue;
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return;
      const id = String(row.getCell(idCol).value ?? "");
      const target = idByTitle.get(`${row.getCell(categoryCol).value ?? ""}|${row.getCell(topicCol).value ?? ""}`);
      if (id && target && target !== id) row.getCell(idCol).value = target;
      for (const c of [prereqCol, revisitCol]) {
        const v = row.getCell(c).value;
        if (typeof v === "string" && v) row.getCell(c).value = remap(v);
      }
    });
  }
  const log = workbook.getWorksheet("SessionLog");
  log?.eachRow((row, rowNumber) => {
    const v = row.getCell(2).value;
    if (rowNumber > 1 && typeof v === "string") row.getCell(2).value = remap(v);
  });
  logEvent(`migration: renumbered ${renames.size} topic ID(s): ${[...renames].map(([a, b]) => `${a}→${b}`).join(", ")}`, "success");
  return renames.size;
}
