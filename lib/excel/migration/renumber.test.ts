import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";
import { allTopics } from "@/scripts/curriculum-data";
import { TOPIC_COLUMN_DEFS, TOPIC_SHEETS } from "../schema";
import { renumberTopicIds } from "./renumber";

vi.mock("../../logging/activity-log", () => ({ logEvent: vi.fn() }));

const column = (key: string) => TOPIC_COLUMN_DEFS.findIndex((d) => d.key === key) + 1;
const [a, b] = allTopics;

function workbook(rows: Record<string, string>[]) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet(TOPIC_SHEETS[0]);
  sheet.addRow(TOPIC_COLUMN_DEFS.map((d) => d.header));
  for (const row of rows) {
    const cells: string[] = [];
    for (const [key, value] of Object.entries(row)) cells[column(key) - 1] = value;
    sheet.addRow(cells);
  }
  const log = wb.addWorksheet("SessionLog");
  log.addRow(["Date", "Topic ID"]);
  log.addRow(["2026-01-01", "OLD-A-1"]);
  log.addRow(["2026-01-02", "KEEP-A-9"]);
  return wb;
}
const cell = (wb: ExcelJS.Workbook, rowNumber: number, key: string) =>
  wb.getWorksheet(TOPIC_SHEETS[0])?.getRow(rowNumber).getCell(column(key)).value;

describe("renumberTopicIds", () => {
  it("changes nothing when every ID already matches the master", () => {
    const wb = workbook([{ id: a.id, category: a.category, topic: a.topic }]);
    expect(renumberTopicIds(wb)).toBe(0);
    expect(cell(wb, 2, "id")).toBe(a.id);
  });

  it("renames a row by its category and title, and rewrites every place that mentions the old ID", () => {
    const wb = workbook([
      { id: "OLD-A-1", category: a.category, topic: a.topic, prerequisitesStr: "OLD-A-1, KEEP-A-9" },
      { id: b.id, category: b.category, topic: b.topic, recommendedRevisitId: "OLD-A-1", prerequisitesStr: "" },
    ]);
    expect(renumberTopicIds(wb)).toBe(1);
    expect(cell(wb, 2, "id")).toBe(a.id);
    expect(cell(wb, 2, "prerequisitesStr")).toBe(`${a.id}, KEEP-A-9`);
    expect(cell(wb, 3, "recommendedRevisitId")).toBe(a.id);
    const log = wb.getWorksheet("SessionLog");
    expect(log?.getRow(2).getCell(2).value).toBe(a.id);
    expect(log?.getRow(3).getCell(2).value).toBe("KEEP-A-9");
  });

  it("leaves rows of topics that are not in the master alone", () => {
    const wb = workbook([{ id: "MINE-X-1", category: "Custom", topic: "My own topic" }]);
    expect(renumberTopicIds(wb)).toBe(0);
    expect(cell(wb, 2, "id")).toBe("MINE-X-1");
  });

  it("copes with a file that has no topic sheet", () => {
    expect(renumberTopicIds(new ExcelJS.Workbook())).toBe(0);
  });
});
