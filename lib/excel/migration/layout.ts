import type ExcelJS from "exceljs";
import { allTopics } from "@/scripts/curriculum-data";
import { META_FIELD_DEFAULTS, TOPIC_COLUMN_DEFS, TOPIC_SHEETS } from "../schema";
import type { SchemaMigrationResult } from "./types";
import { applyTopicValidations } from "./validations";

// Snapshot of everything the layout step controls, so "did anything change" is decided by comparison rather than
// by hand-tracking every branch. A file that already matches the master is never rewritten.
export function workbookFingerprint(workbook: ExcelJS.Workbook): string {
  return JSON.stringify(
    workbook.worksheets.map((sheet) => ({
      name: sheet.name,
      values: sheet.getSheetValues(),
      widths: Array.from({ length: sheet.columnCount }, (_, i) => sheet.getColumn(i + 1).width ?? null),
      wraps: Array.from({ length: sheet.columnCount }, (_, i) => sheet.getColumn(i + 1).alignment?.wrapText ?? null),
      // Compared by meaning, not by the library's internal representation: a freshly set frozen header and the
      // same header read back from disk carry different (but equivalent) objects, and validations are keyed by
      // cell address, which differs by where a rule was attached.
      // A sheet with no view settings reads back as null (seen on Meta of a freshly created profile).
      views: (sheet.views ?? []).map((v) => {
        const split = v as { xSplit?: number; ySplit?: number; state?: string };
        return { state: split.state, xSplit: split.xSplit ?? 0, ySplit: split.ySplit ?? 0 };
      }),
      validations: Object.values(
        (sheet as unknown as { dataValidations?: { model?: Record<string, unknown> } }).dataValidations?.model ?? {}
      )
        .map((raw) => {
          const rule = raw as Record<string, unknown>;
          return JSON.stringify({
            type: rule.type ?? null,
            operator: rule.operator ?? null,
            formulae: JSON.stringify(rule.formulae ?? []),
            allowBlank: !!rule.allowBlank,
            showErrorMessage: !!rule.showErrorMessage,
            error: rule.error ?? "",
            errorTitle: rule.errorTitle ?? "",
          });
        })
        // Distinct rules only: a file stores a rule once per cell, a freshly added one once per range.
        .filter((rule, i, all) => all.indexOf(rule) === i)
        .sort(),
    }))
  );
}

// Removes every row. exceljs's multi-row spliceRows(1, n) silently removes nothing (confirmed on a real file), so
// rows are removed one at a time from the bottom up.
export function clearSheetRows(sheet: ExcelJS.Worksheet): void {
  for (let i = sheet.rowCount; i >= 1; i--) sheet.spliceRows(i, 1);
}

// Brings one Topics/Libraries sheet to the master layout, keeping every row's data:
//  - columns in the master's order (matched by header name, so a file built with columns in another order is
//    rebuilt correctly; any column the master doesn't have is kept at the end, never dropped);
//  - rows in curriculum order;
//  - a topic that is NOT in the curriculum is removed only if it holds no progress at all — a started topic is
//    kept (at the end) and reported, because removing a student's progress is never automatic;
//  - the same widths, wrapping, frozen header and validations as the master.
export function normalizeTopicSheet(sheet: ExcelJS.Worksheet, sheetName: "Topics" | "Libraries", result: SchemaMigrationResult): void {
  const prefix = sheetName === "Topics" ? "PY-" : "LIB-";
  const order = new Map(allTopics.filter((t) => t.id.startsWith(prefix)).map((t, i) => [t.id, i]));
  const targetHeaders = TOPIC_COLUMN_DEFS.map((d) => d.header);
  const headerCount = Math.max(sheet.columnCount, TOPIC_COLUMN_DEFS.length);
  const headers = Array.from({ length: headerCount }, (_, i) => String(sheet.getRow(1).getCell(i + 1).value ?? "").trim());
  const colOf = (header: string) => headers.indexOf(header) + 1; // 1-based, 0 if absent
  const extraHeaders = headers.filter((h) => h && !targetHeaders.includes(h));
  const hasProgress = (get: (h: string) => unknown) =>
    String(get("Status") ?? "") !== "not_started" ||
    Number(get("Attempts") ?? 0) > 0 ||
    Number(get("Score (0-100)") ?? 0) > 0 ||
    ["Covered aspects", "Confirmed aspects", "Facet plan", "Difficulties", "Last reviewed"].some((h) => String(get(h) ?? "") !== "");

  type Entry = { id: string; values: unknown[]; extras: unknown[]; get: (h: string) => unknown };
  const entries: Entry[] = [];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const get = (h: string) => {
      const c = colOf(h);
      return c ? row.getCell(c).value : undefined;
    };
    const id = String(get("ID") ?? "");
    if (!id) return;
    entries.push({
      id,
      values: targetHeaders.map((h) => get(h) ?? ""),
      extras: extraHeaders.map((h) => get(h) ?? ""),
      get,
    });
  });

  const known: Entry[] = [];
  const unknown: Entry[] = [];
  for (const e of entries) {
    if (order.has(e.id)) known.push(e);
    else if (hasProgress(e.get)) {
      unknown.push(e);
      result.keptUnknownTopics.push(e.id);
    } else result.removedTopics.push(e.id);
  }
  known.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

  // Rewrite the sheet in place: the header row, then the rows in the chosen order.
  clearSheetRows(sheet);
  sheet.addRow([...targetHeaders, ...extraHeaders]);
  for (const e of [...known, ...unknown]) sheet.addRow([...e.values, ...e.extras]);
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  // Widths and wrapping by column NUMBER: a file read back from disk has no column keys, which
  // applyColumnWrapping() relies on for newly generated sheets.
  TOPIC_COLUMN_DEFS.forEach((d, i) => {
    const col = sheet.getColumn(i + 1);
    col.width = d.width;
    if (d.wrap) col.alignment = { wrapText: true, vertical: "top" };
  });
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  applyTopicValidations(sheet);
}

// Meta: the master's field order, values kept by field name; any field the master doesn't have stays at the end.
export function normalizeMetaSheet(meta: ExcelJS.Worksheet): void {
  const order = new Map(META_FIELD_DEFAULTS.map((d, i) => [d.field, i]));
  const rows: { field: string; value: unknown }[] = [];
  meta.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const field = String(row.getCell(1).value ?? "");
    if (field) rows.push({ field, value: row.getCell(2).value ?? "" });
  });
  rows.sort((a, b) => (order.get(a.field) ?? 1e6) - (order.get(b.field) ?? 1e6));
  clearSheetRows(meta);
  meta.addRow(["Field", "Value"]);
  meta.getRow(1).font = { bold: true };
  for (const r of rows) meta.addRow([r.field, r.value]);
}

export function normalizeLayout(workbook: ExcelJS.Workbook, result: SchemaMigrationResult): void {
  for (const sheetName of TOPIC_SHEETS) {
    const sheet = workbook.getWorksheet(sheetName);
    if (sheet) normalizeTopicSheet(sheet, sheetName, result);
  }
  const meta = workbook.getWorksheet("Meta");
  if (meta) normalizeMetaSheet(meta);
  const log = workbook.getWorksheet("SessionLog");
  if (log) log.views = [{ state: "frozen", ySplit: 1 }];
}
