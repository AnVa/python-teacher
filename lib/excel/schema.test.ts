import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { applyColumnWrapping } from "./schema";

describe("applyColumnWrapping", () => {
  it("wraps text at the top of the cell in the columns marked for it, and leaves the others alone", () => {
    const sheet = new ExcelJS.Workbook().addWorksheet("S");
    sheet.columns = [{ key: "a" }, { key: "b" }, { key: "c" }];
    applyColumnWrapping(sheet, [{ key: "a", wrap: true }, { key: "b" }, { key: "c", wrap: false }]);
    expect(sheet.getColumn("a").alignment).toEqual({ wrapText: true, vertical: "top" });
    expect(sheet.getColumn("b").alignment).toBeUndefined();
    expect(sheet.getColumn("c").alignment).toBeUndefined();
  });

  it("also applies to rows added later", () => {
    const sheet = new ExcelJS.Workbook().addWorksheet("S");
    sheet.columns = [{ key: "a" }];
    applyColumnWrapping(sheet, [{ key: "a", wrap: true }]);
    sheet.addRow({ a: "text" });
    expect(sheet.getRow(1).getCell(1).alignment).toMatchObject({ wrapText: true });
  });
});
