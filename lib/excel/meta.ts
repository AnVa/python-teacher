import type ExcelJS from "exceljs";
import { cellText } from "./cells";

// The profile's settings on the Meta sheet, found by the name in the first column. Never by row number: numbers drifted
// from the sheet once, and every value then sat one row above its label.
export const META = {
  name: "Student name",
  createdAt: "Profile created at",
  pace: "Preferred pace",
  learningLanguage: "Learning language",
  currentTopic: "Current topic (ID)",
  lastSession: "Last session",
} as const;

function findRow(sheet: ExcelJS.Worksheet, field: string): ExcelJS.Row | undefined {
  let found: ExcelJS.Row | undefined;
  sheet.eachRow((row, n) => {
    if (n > 1 && !found && cellText(row.getCell(1)).trim() === field) found = row;
  });
  return found;
}

// "" when the workbook has no Meta sheet or no such field.
export function readMeta(workbook: ExcelJS.Workbook, field: string): string {
  const sheet = workbook.getWorksheet("Meta");
  const row = sheet ? findRow(sheet, field) : undefined;
  return row ? cellText(row.getCell(2)).trim() : "";
}

// Writes the value, adding the row when the file does not have the field yet.
export function writeMeta(workbook: ExcelJS.Workbook, field: string, value: string): void {
  const sheet = workbook.getWorksheet("Meta");
  if (!sheet) return;
  const row = findRow(sheet, field);
  if (row) row.getCell(2).value = value;
  else sheet.addRow([field, value]);
}
