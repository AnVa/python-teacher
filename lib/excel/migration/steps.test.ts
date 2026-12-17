import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { META, readMeta, writeMeta } from "../meta";
import { applySchemaSteps, CURRENT_SCHEMA_VERSION, forEachTopicRow, readSchemaVersion, type SchemaStep, writeSchemaVersion } from "./steps";

function workbook() {
  const wb = new ExcelJS.Workbook();
  wb.addWorksheet("Meta").addRow(["Field", "Value"]);
  const topics = wb.addWorksheet("Topics");
  topics.addRow(["ID"]);
  topics.addRow(["PY-1"]);
  topics.addRow([""]);
  topics.addRow(["PY-2"]);
  return wb;
}

describe("schema version", () => {
  it("is 0 for a file without one and can be written and read back", () => {
    const wb = workbook();
    expect(readSchemaVersion(wb)).toBe(0);
    writeSchemaVersion(wb, 3);
    expect(readSchemaVersion(wb)).toBe(3);
    writeSchemaVersion(wb, 4);
    expect(readSchemaVersion(wb)).toBe(4);
    expect(wb.getWorksheet("Meta")?.rowCount).toBe(2);
  });
});

describe("applySchemaSteps", () => {
  const step = (version: number, log: number[]): SchemaStep => ({
    version,
    description: `step ${version}`,
    apply: () => void log.push(version),
  });

  it("runs only the steps above the file's version, in order, and stamps the version", () => {
    const wb = workbook();
    writeSchemaVersion(wb, 1);
    const log: number[] = [];
    const ran = applySchemaSteps(wb, [step(4, log), step(2, log), step(3, log)]);
    expect(log).toEqual([2, 3, 4]);
    expect(ran).toEqual(["v2: step 2", "v3: step 3", "v4: step 4"]);
  });

  it("brings a file with the shipped steps to the current version", () => {
    const wb = workbook();
    applySchemaSteps(wb);
    expect(readSchemaVersion(wb)).toBe(CURRENT_SCHEMA_VERSION);
  });

  it("does nothing the second time", () => {
    const wb = workbook();
    const log: number[] = [];
    applySchemaSteps(wb, [step(2, log)]);
    expect(applySchemaSteps(wb, [step(2, log)])).toEqual([]);
    expect(log).toEqual([2]);
  });
});

describe("the shipped steps: settings that sat one row above their labels", () => {
  const shifted = () => {
    const wb = workbook();
    writeMeta(wb, META.pace, "Russian");
    writeMeta(wb, META.learningLanguage, "PY-BASIC-03");
    writeMeta(wb, META.currentTopic, "2026-01-01T10:00:00.000Z");
    writeMeta(wb, META.lastSession, "");
    return wb;
  };

  it("moves each value back to its label", () => {
    const wb = shifted();
    applySchemaSteps(wb);
    expect(readMeta(wb, META.pace)).toBe("medium");
    expect(readMeta(wb, META.learningLanguage)).toBe("Russian");
    expect(readMeta(wb, META.currentTopic)).toBe("PY-BASIC-03");
    expect(readMeta(wb, META.lastSession)).toBe("2026-01-01T10:00:00.000Z");
  });

  it("empties the topic and the session of a profile that never opened a topic", () => {
    const wb = shifted();
    writeMeta(wb, META.learningLanguage, "English");
    writeMeta(wb, META.currentTopic, "");
    applySchemaSteps(wb);
    expect(readMeta(wb, META.learningLanguage)).toBe("Russian");
    expect(readMeta(wb, META.currentTopic)).toBe("");
    expect(readMeta(wb, META.lastSession)).toBe("");
  });

  it("does not touch a file whose settings are in place", () => {
    const wb = workbook();
    writeMeta(wb, META.pace, "fast");
    writeMeta(wb, META.learningLanguage, "Spanish");
    writeMeta(wb, META.currentTopic, "PY-BASIC-01");
    applySchemaSteps(wb);
    expect([readMeta(wb, META.pace), readMeta(wb, META.learningLanguage), readMeta(wb, META.currentTopic)]).toEqual([
      "fast",
      "Spanish",
      "PY-BASIC-01",
    ]);
  });
});

describe("forEachTopicRow", () => {
  it("visits the rows that have an id and skips the header and blank rows", () => {
    const seen: string[] = [];
    forEachTopicRow(workbook(), (row, sheet) => seen.push(`${sheet}:${row.getCell(1).value}`));
    expect(seen).toEqual(["Topics:PY-1", "Topics:PY-2"]);
  });
});
