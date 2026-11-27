import ExcelJS from "exceljs";
import { atomicWriteWorkbook, userProgressPath, withFileLock } from "../io";

export interface SessionLogEntry {
  topicId: string;
  type: string;
  summary: string;
  mistakes: string;
  agentNotes: string;
}

export async function appendSessionLog(slug: string, entry: SessionLogEntry): Promise<void> {
  const filePath = userProgressPath(slug);
  await withFileLock(filePath, async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const sheet = workbook.getWorksheet("SessionLog");
    if (!sheet) return;
    sheet.addRow([new Date().toISOString(), entry.topicId, entry.type, entry.summary, entry.mistakes, entry.agentNotes]);
    await atomicWriteWorkbook(workbook, filePath);
  });
}
