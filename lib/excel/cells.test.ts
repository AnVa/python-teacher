import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { cellNumber, cellText, normalizeStatus } from "./cells";

function cellWith(value: ExcelJS.CellValue) {
  const sheet = new ExcelJS.Workbook().addWorksheet("t");
  const cell = sheet.getCell("A1");
  cell.value = value;
  return cell;
}

describe("cellText", () => {
  it("returns trimmed text of strings and numbers", () => {
    expect(cellText(cellWith("  done  "))).toBe("done");
    expect(cellText(cellWith(42))).toBe("42");
  });

  it("is empty for an empty cell", () => {
    expect(cellText(cellWith(null))).toBe("");
  });

  it("reads rich text pasted from another document as its plain text", () => {
    expect(cellText(cellWith({ richText: [{ text: "Com" }, { text: "pleted" }] }))).toBe("Completed");
  });

  it("reads a formula by its result", () => {
    expect(cellText(cellWith({ formula: "1+1", result: 2 }))).toBe("2");
  });
});

describe("cellNumber", () => {
  it("reads numbers and numeric text", () => {
    expect(cellNumber(cellWith(7), 0)).toBe(7);
    expect(cellNumber(cellWith("80"), 0)).toBe(80);
  });

  it("accepts a percent sign and a decimal comma", () => {
    expect(cellNumber(cellWith("80%"), 0)).toBe(80);
    expect(cellNumber(cellWith("7,5"), 0)).toBe(7.5);
  });

  it("falls back for empty or unreadable cells", () => {
    expect(cellNumber(cellWith(null), 3)).toBe(3);
    expect(cellNumber(cellWith("many"), 3)).toBe(3);
  });
});

describe("normalizeStatus", () => {
  it.each([
    ["not_started", "not_started"],
    ["Not Started", "not_started"],
    ["in-progress", "in_progress"],
    ["IN_PROGRESS", "in_progress"],
    ["completed", "completed"],
    [" Completed ", "completed"],
    ["COMPLETED", "completed"],
    ["done", "completed"],
    ["known", "completed"],
    ["skip", "completed"],
    ["знаю", "completed"],
    ["пропустить", "completed"],
    ["needs review", "needs_review"],
    ["повторить", "needs_review"],
  ])("reads %j as %s", (raw, expected) => {
    expect(normalizeStatus(raw)).toBe(expected);
  });

  it("returns null for unknown words", () => {
    expect(normalizeStatus("maybe")).toBeNull();
    expect(normalizeStatus("")).toBeNull();
  });
});
