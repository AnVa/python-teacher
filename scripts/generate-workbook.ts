// Builds master_topics.xlsx from curriculum-data.ts.
// Run: npm run generate:workbook

import fs from "node:fs";
import path from "node:path";
import ExcelJS from "exceljs";
import { applyColumnWrapping, applyTopicValidations, META_FIELD_DEFAULTS, TOPIC_COLUMN_DEFS } from "../lib/excel";
// Single source of truth for columns/meta fields — see TOPIC_COLUMN_DEFS/META_FIELD_DEFAULTS in
// lib/excel/. This script used to keep its own copy of the column list, which meant adding a new one
// (see CoveredAspects) required editing two places and risked drifting from the positional indices that
// schema migration (migrateUserSchema()) and the rest of lib/excel/ rely on.
import { CURRENT_SCHEMA_VERSION, SCHEMA_VERSION_FIELD } from "../lib/excel/migration/steps";
import { allTopics, type TopicRow } from "./curriculum-data";

function addTopicSheet(workbook: ExcelJS.Workbook, name: string, rows: TopicRow[]) {
  const sheet = workbook.addWorksheet(name);
  sheet.columns = TOPIC_COLUMN_DEFS.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  applyColumnWrapping(sheet, TOPIC_COLUMN_DEFS);

  for (const t of rows) {
    sheet.addRow({
      id: t.id,
      category: t.category,
      topic: t.topic,
      subtopic: t.subtopic,
      level: t.level,
      prerequisitesStr: t.prerequisites.join(", "),
      officialDocsUrl: t.officialDocsUrl,
      status: "not_started",
      score: 0,
      attempts: 0,
      lastReviewedAt: "",
      difficulties: "",
      recommendedRevisitId: "",
      priority: t.priority,
      coveredAspects: "",
      confirmedAspects: "",
    });
  }

  // Hand-editable in Excel — the same validation rules every profile gets (see applyTopicValidations).
  applyTopicValidations(sheet);

  return sheet;
}

function addMetaSheet(workbook: ExcelJS.Workbook) {
  const sheet = workbook.addWorksheet("Meta");
  sheet.columns = [
    { header: "Field", key: "field", width: 24 },
    { header: "Value", key: "value", width: 40 },
  ];
  sheet.getRow(1).font = { bold: true };
  sheet.addRows(
    META_FIELD_DEFAULTS.map(
      (def) =>
        // Left empty in the master: createUser() stamps the creation date onto each new profile. A fixed date
        // here would be copied into every new profile.
        def
    )
  );
  // New profiles start at the current data-step version, so they skip every one-off step (lib/excel/migration/steps.ts).
  sheet.addRow([SCHEMA_VERSION_FIELD, CURRENT_SCHEMA_VERSION]);
}

function addSessionLogSheet(workbook: ExcelJS.Workbook) {
  const sheet = workbook.addWorksheet("SessionLog");
  const columns = [
    { header: "Timestamp", key: "timestamp", width: 20 },
    { header: "Topic ID", key: "topicId", width: 16 },
    { header: "Type", key: "type", width: 16 },
    { header: "Summary", key: "summary", width: 50, wrap: true },
    { header: "Mistakes/difficulties", key: "mistakes", width: 40, wrap: true },
    { header: "Agent notes", key: "agentNotes", width: 40, wrap: true },
  ];
  sheet.columns = columns;
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  applyColumnWrapping(sheet, columns);
}

async function main() {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "python-teacher";
  workbook.created = new Date();

  addMetaSheet(workbook);
  addTopicSheet(
    workbook,
    "Topics",
    allTopics.filter((t) => t.id.startsWith("PY-"))
  );
  addTopicSheet(
    workbook,
    "Libraries",
    allTopics.filter((t) => t.id.startsWith("LIB-"))
  );
  addSessionLogSheet(workbook);

  const outDir = path.join(process.cwd(), "data", "templates");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, "master_topics.xlsx");
  await workbook.xlsx.writeFile(outPath);

  console.log(`Generated file: ${outPath}`);
  console.log(`Total topics: ${allTopics.length}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
