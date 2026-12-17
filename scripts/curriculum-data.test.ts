import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { allTopics, libraryTopics, pythonTopics } from "./curriculum-data";

describe("the curriculum", () => {
  it("has a topic id only once", () => {
    const ids = allTopics.map((t) => t.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });

  it("names every topic by a title that is unique within its category (migration renames rows by it)", () => {
    const keys = allTopics.map((t) => `${t.category}|${t.topic}`);
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });

  it("keeps the Python and the library topics on their own id prefix, as the migration expects", () => {
    expect(pythonTopics.every((t) => t.id.startsWith("PY-"))).toBe(true);
    expect(libraryTopics.every((t) => t.id.startsWith("LIB-"))).toBe(true);
    expect(allTopics).toHaveLength(pythonTopics.length + libraryTopics.length);
  });

  it("gives every topic the fields a lesson needs", () => {
    for (const t of allTopics) {
      expect(t.id, t.id).toMatch(/^(PY|LIB)-[A-Z0-9]+-\d+$/);
      expect(t.category.trim(), t.id).not.toBe("");
      expect(t.topic.trim(), t.id).not.toBe("");
      expect(t.subtopic.trim(), t.id).not.toBe("");
      expect(["beginner", "intermediate", "advanced"], t.id).toContain(t.level);
      expect(t.officialDocsUrl, t.id).toMatch(/^https:\/\//);
      expect(Number.isInteger(t.priority) && t.priority >= 1, t.id).toBe(true);
    }
  });

  it("lists the facets of a subtopic without blanks or duplicates, because progress is tracked by them", () => {
    for (const t of allTopics) {
      const facets = t.subtopic.split(",").map((s) => s.trim());
      expect(facets.every(Boolean), t.id).toBe(true);
      expect(new Set(facets.map((f) => f.toLowerCase())).size, t.id).toBe(facets.length);
    }
  });

  it("only requires topics that exist", () => {
    const ids = new Set(allTopics.map((t) => t.id));
    for (const t of allTopics) for (const p of t.prerequisites) expect(ids.has(p), `${t.id} requires ${p}`).toBe(true);
  });

  it("has no topic that requires itself, directly or through other topics (it could never be unlocked)", () => {
    const requires = new Map(allTopics.map((t) => [t.id, t.prerequisites]));
    const state = new Map<string, "visiting" | "done">();
    const visit = (id: string, path: string[]) => {
      if (state.get(id) === "done") return;
      if (state.get(id) === "visiting") throw new Error(`cycle: ${[...path, id].join(" -> ")}`);
      state.set(id, "visiting");
      for (const p of requires.get(id) ?? []) visit(p, [...path, id]);
      state.set(id, "done");
    };
    for (const id of requires.keys()) visit(id, []);
  });

  it("has a topic that can be started on the first day", () => {
    expect(allTopics.filter((t) => t.prerequisites.length === 0).length).toBeGreaterThan(0);
    expect(allTopics[0].prerequisites).toEqual([]);
  });

  it("puts a topic after what it requires in the study order of its category", () => {
    const byId = new Map(allTopics.map((t) => [t.id, t]));
    for (const t of allTopics) {
      for (const p of t.prerequisites) {
        const pre = byId.get(p);
        if (pre && pre.category === t.category) expect(pre.priority, `${t.id} after ${p}`).toBeLessThanOrEqual(t.priority);
      }
    }
  });
});

describe("the master template (data/templates/master_topics.xlsx)", () => {
  it("lists exactly the topics of the curriculum, with the plan's own fields, so that new profiles start from the current plan", async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile("data/templates/master_topics.xlsx");
    const rows = new Map<string, ExcelJS.Row>();
    for (const name of ["Topics", "Libraries"]) {
      workbook.getWorksheet(name)?.eachRow((row, n) => {
        if (n > 1 && row.getCell(1).text) rows.set(row.getCell(1).text, row);
      });
    }
    expect([...rows.keys()].sort()).toEqual(allTopics.map((t) => t.id).sort());
    for (const t of allTopics) {
      const row = rows.get(t.id) as ExcelJS.Row;
      expect([row.getCell(2).text, row.getCell(3).text, row.getCell(4).text], t.id).toEqual([t.category, t.topic, t.subtopic]);
      expect(row.getCell(8).text, t.id).toBe("not_started");
    }
  });

  it("has the profile settings and the current schema version", async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile("data/templates/master_topics.xlsx");
    const fields = new Map<string, string>();
    workbook.getWorksheet("Meta")?.eachRow((row, n) => {
      if (n > 1) fields.set(row.getCell(1).text, row.getCell(2).text);
    });
    for (const f of ["Student name", "Preferred pace", "Learning language", "Current topic (ID)", "Last session"])
      expect(fields.has(f), f).toBe(true);
    const { CURRENT_SCHEMA_VERSION, SCHEMA_VERSION_FIELD } = await import("@/lib/excel/migration/steps");
    expect(Number(fields.get(SCHEMA_VERSION_FIELD))).toBe(CURRENT_SCHEMA_VERSION);
  });
});
