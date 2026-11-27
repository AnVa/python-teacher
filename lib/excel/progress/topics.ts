import ExcelJS from "exceljs";
import { atomicWriteWorkbook, userProgressPath, withFileLock } from "../io";

// A topic the tutor adds to the plan on its own (e.g. a subject the student asked about that the curriculum lacks).
export interface NewTopic {
  id: string;
  category: string;
  topic: string;
  subtopic: string;
  level: string;
  prerequisites: string[];
  officialDocsUrl: string;
  priority: number;
  targetSheet: "Topics" | "Libraries";
}

// Appends the topic under the file lock, so a concurrent progress update cannot overwrite the new row.
export async function addTopic(slug: string, newTopic: NewTopic): Promise<void> {
  const filePath = userProgressPath(slug);
  await withFileLock(filePath, async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);

    const sheet = workbook.getWorksheet(newTopic.targetSheet);
    if (!sheet) throw new Error(`Sheet ${newTopic.targetSheet} not found`);

    let exists = false;
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber === 1 || exists) return;
      if (String(row.getCell(1).value) === newTopic.id) exists = true;
    });
    if (exists) throw new Error(`A topic with ID ${newTopic.id} already exists`);

    // exceljs doesn't preserve column.key when a file is read back from disk — addRow(object) silently
    // writes an empty row. So we pass values as a positional array in the sheet's column order instead
    // (see TOPIC_COLUMN_DEFS above).
    sheet.addRow([
      newTopic.id,
      newTopic.category,
      newTopic.topic,
      newTopic.subtopic,
      newTopic.level,
      newTopic.prerequisites.join(", "),
      newTopic.officialDocsUrl,
      "not_started",
      0,
      0,
      "",
      "",
      "",
      newTopic.priority,
      "",
      "",
      "",
    ]);

    await atomicWriteWorkbook(workbook, filePath);
  });
}
