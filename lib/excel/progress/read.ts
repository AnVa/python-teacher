import ExcelJS from "exceljs";
import { logEvent } from "../../logging/activity-log";
import { cellNumber, cellText, normalizeStatus } from "../cells";
import { userProgressPath } from "../io";
import type { TopicProgress } from "../schema";
import { TOPIC_SHEETS } from "../schema";
import { parsePartScores } from "./part-scores";

// Reads every topic row of a profile's workbook (Topics + Libraries sheets) — Excel is the source of truth for progress.
// Columns are read by number, so their order in schema.ts must not change without a migration.
export async function readProgress(slug: string): Promise<TopicProgress[]> {
  const filePath = userProgressPath(slug);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(filePath);

  const result: TopicProgress[] = [];
  for (const sheetName of TOPIC_SHEETS) {
    const sheet = workbook.getWorksheet(sheetName);
    if (!sheet) continue;
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1) return; // the header row
      const text = (col: number) => cellText(row.getCell(col));
      const num = (col: number, fallback: number) => cellNumber(row.getCell(col), fallback);
      const list = (col: number) =>
        text(col)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
      // A blank row (a stray line a person left in the sheet) is not a topic.
      if (!text(1)) return;
      const statusText = text(8);
      const status = statusText ? normalizeStatus(statusText) : "not_started";
      if (!status)
        logEvent(`progress file of ${slug}: topic ${text(1)} has an unknown status "${statusText}" — read as not_started`, "error");
      result.push({
        id: text(1),
        category: text(2),
        topic: text(3),
        subtopic: text(4),
        level: text(5),
        prerequisites: list(6),
        officialDocsUrl: text(7),
        status: status ?? "not_started",
        score: num(9, 0),
        attempts: num(10, 0),
        lastReviewedAt: text(11),
        difficulties: text(12),
        recommendedRevisitId: text(13),
        priority: num(14, 5),
        coveredAspects: list(15),
        confirmedAspects: list(16),
        facetPlan: text(17)
          .split("\n")
          .map((s) => s.trim())
          .filter(Boolean),
        partScores: parsePartScores(text(18)),
        sheet: sheetName,
        rowNumber,
      });
    });
  }
  return result;
}
