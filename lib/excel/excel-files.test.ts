import fsp from "node:fs/promises";
import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useTempDataDir } from "@/test-support/temp-data";

type ExcelModule = typeof import("@/lib/excel");
let excel: ExcelModule;
let restore: () => Promise<void>;

beforeAll(async () => {
  const temp = await useTempDataDir();
  restore = temp.restore;
  excel = await import("@/lib/excel");
});

afterAll(async () => {
  await restore();
});

async function openWorkbook(slug: string) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(excel.userProgressPath(slug));
  return workbook;
}

describe("profiles", () => {
  it("creates a profile from the template and lists it", async () => {
    await excel.createUser("anna", "Anna", "Russian");
    expect(await excel.listUsers()).toContain("anna");
    const profiles = await excel.listUserProfiles();
    expect(profiles.find((p) => p.slug === "anna")).toMatchObject({ name: "Anna" });
    expect(await excel.getUserLanguage("anna")).toBe("Russian");
  });

  it("refuses to create the same profile twice", async () => {
    await excel.createUser("twice", "Twice");
    await expect(excel.createUser("twice", "Twice again")).rejects.toThrow("Profile already exists");
  });

  it("creates one profile only when two requests race", async () => {
    const results = await Promise.allSettled([excel.createUser("race", "A"), excel.createUser("race", "B")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("rejects names that could leave the users folder", async () => {
    for (const bad of ["../evil", "A B", "UPPER", "", "a/b", "x".repeat(65)]) {
      expect(excel.userSlugValid(bad)).toBe(false);
      await expect(excel.createUser(bad, "x")).rejects.toThrow("Invalid profile name");
    }
    expect(() => excel.userProgressPath("../evil")).toThrow("Invalid profile name");
  });

  it("falls back to English for an unknown profile", async () => {
    expect(await excel.getUserLanguage("nobody")).toBe("English");
  });

  it("remembers the last session and the current topic", async () => {
    await excel.createUser("session", "Session");
    await excel.touchLastSession("session", "PY-BASIC-01");
    expect(await excel.getCurrentTopicId("session")).toBe("PY-BASIC-01");
    const profile = (await excel.listUserProfiles()).find((p) => p.slug === "session");
    expect(profile?.lastSessionAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe("reading progress", () => {
  it("reads the curriculum of a new profile as not started", async () => {
    await excel.createUser("reader", "Reader");
    const rows = await excel.readProgress("reader");
    expect(rows.length).toBeGreaterThan(100);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
    expect(rows.every((r) => r.status === "not_started")).toBe(true);
    expect(rows[0]).toMatchObject({ id: "PY-BASIC-01", attempts: 0 });
  });

  it("understands statuses a person typed by hand", async () => {
    await excel.createUser("hand", "Hand");
    const workbook = await openWorkbook("hand");
    const sheet = workbook.getWorksheet("Topics");
    if (!sheet) throw new Error("no Topics sheet");
    sheet.getCell("H2").value = " COMPLETED ";
    sheet.getCell("H3").value = "known";
    sheet.getCell("H4").value = "whatever";
    sheet.getCell("I2").value = "80%";
    await workbook.xlsx.writeFile(excel.userProgressPath("hand"));
    const rows = await excel.readProgress("hand");
    expect(rows[0]).toMatchObject({ status: "completed", score: 80 });
    expect(rows[1].status).toBe("completed");
    expect(rows[2].status).toBe("not_started");
  });

  it("skips a blank row left in the sheet", async () => {
    await excel.createUser("blank", "Blank");
    const before = (await excel.readProgress("blank")).length;
    const workbook = await openWorkbook("blank");
    workbook.getWorksheet("Topics")?.addRow([]);
    await workbook.xlsx.writeFile(excel.userProgressPath("blank"));
    expect((await excel.readProgress("blank")).length).toBe(before);
  });
});

describe("updateProgress", () => {
  const ID = "PY-BASIC-01";
  const row = async (slug: string) => (await excel.readProgress(slug)).find((r) => r.id === ID);

  it("counts attempts and marks the topic in progress", async () => {
    await excel.createUser("upd1", "U");
    await excel.updateProgress("upd1", [{ id: ID, status: "in_progress", attemptsIncrement: 1 }]);
    await excel.updateProgress("upd1", [{ id: ID, attemptsIncrement: 2 }]);
    expect(await row("upd1")).toMatchObject({ status: "in_progress", attempts: 3 });
  });

  it("reports an id that does not exist", async () => {
    await excel.createUser("upd2", "U");
    const results = await excel.updateProgress("upd2", [{ id: "NOPE-1", attemptsIncrement: 1 }]);
    expect(results).toEqual([{ id: "NOPE-1", found: false }]);
  });

  it("appends difficulties instead of replacing them", async () => {
    await excel.createUser("upd3", "U");
    await excel.updateProgress("upd3", [{ id: ID, difficultiesAdd: "Quiz [int], wrong: x" }]);
    await excel.updateProgress("upd3", [{ id: ID, difficultiesAdd: "Exercise [float]: not accepted" }]);
    expect((await row("upd3"))?.difficulties).toBe("Quiz [int], wrong: x; Exercise [float]: not accepted");
  });

  it("merges confirmed and covered parts without duplicates", async () => {
    await excel.createUser("upd4", "U");
    await excel.updateProgress("upd4", [{ id: ID, confirmedAspectsAdd: ["int"], coveredAspectsAdd: ["int", "float"] }]);
    await excel.updateProgress("upd4", [{ id: ID, confirmedAspectsAdd: ["INT", "float"], coveredAspectsAdd: ["float"] }]);
    const topic = await row("upd4");
    expect(topic?.confirmedAspects).toEqual(["int", "float"]);
    expect(topic?.coveredAspects).toEqual(["int", "float"]);
  });

  it("starts a topic set back to not_started by hand from nothing, old part scores included", async () => {
    await excel.createUser("redo", "R");
    await excel.updateProgress("redo", [{ id: ID, status: "in_progress", attemptsIncrement: 2, facetPlan: ["int", "float"] }]);
    await excel.updateProgress("redo", [
      { id: ID, partScores: [{ part: "int", kind: "exercise", score: 10 }], confirmedAspectsAdd: ["int"], coveredAspectsAdd: ["int"] },
    ]);
    const workbook = await openWorkbook("redo");
    const status = workbook.getWorksheet("Topics")?.getCell("H2");
    if (!status) throw new Error("no Topics sheet");
    status.value = "not_started";
    await workbook.xlsx.writeFile(excel.userProgressPath("redo"));
    await excel.updateProgress("redo", [{ id: ID, status: "in_progress" }]);
    expect(await row("redo")).toMatchObject({ attempts: 0, score: 0, coveredAspects: [], confirmedAspects: [], partScores: {} });
  });

  it("keeps the best part score and derives the topic score from the parts", async () => {
    await excel.createUser("upd5", "U");
    await excel.updateProgress("upd5", [{ id: ID, facetPlan: ["int", "float"] }]);
    await excel.updateProgress("upd5", [
      { id: ID, partScores: [{ part: "int", kind: "exercise", score: 4 }], confirmedAspectsAdd: ["int"] },
    ]);
    await excel.updateProgress("upd5", [{ id: ID, partScores: [{ part: "int", kind: "exercise", score: 10 }] }]);
    const topic = await row("upd5");
    expect(topic?.partScores.int).toEqual({ exercise: 10 });
    expect(topic?.score).toBe(50);
  });

  it("does not let a model close a topic that was barely attempted", async () => {
    await excel.createUser("upd6", "U");
    const results = await excel.updateProgress("upd6", [{ id: ID, status: "completed", attemptsIncrement: 1 }]);
    expect(results[0].completionRejected).toBeTruthy();
    expect((await row("upd6"))?.status).not.toBe("completed");
  });

  it("closes the topic by itself when every part is explained, confirmed and practised", async () => {
    await excel.createUser("upd7", "U");
    await excel.updateProgress("upd7", [{ id: ID, facetPlan: ["a", "b"], attemptsIncrement: 4 }]);
    await excel.updateProgress("upd7", [{ id: ID, coveredAspectsAdd: ["a", "b"], confirmedAspectsAdd: ["a", "b"] }]);
    const results = await excel.updateProgress("upd7", [{ id: ID, closeIfReady: true }]);
    expect(results[0].autoCompleted).toBe(true);
    expect((await row("upd7"))?.status).toBe("completed");
  });

  it("does not close a topic along the way, only when asked", async () => {
    await excel.createUser("upd8", "U");
    await excel.updateProgress("upd8", [{ id: ID, facetPlan: ["a"], attemptsIncrement: 4 }]);
    await excel.updateProgress("upd8", [{ id: ID, coveredAspectsAdd: ["a"], confirmedAspectsAdd: ["a"] }]);
    expect((await row("upd8"))?.status).not.toBe("completed");
  });

  it("takes confirmation away from a part sent back to revision", async () => {
    await excel.createUser("upd9", "U");
    await excel.updateProgress("upd9", [{ id: ID, facetPlan: ["a", "b"], confirmedAspectsAdd: ["a", "b"], attemptsIncrement: 5 }]);
    await excel.updateProgress("upd9", [{ id: ID, revisit: [{ part: "b", reason: "not grasped" }] }]);
    const topic = await row("upd9");
    expect(topic?.confirmedAspects).toEqual(["a"]);
    expect(topic?.difficulties).toContain("Revisit [b]: not grasped");
  });

  it("does not lose updates when several arrive at once", async () => {
    await excel.createUser("upd10", "U");
    await Promise.all(Array.from({ length: 8 }, () => excel.updateProgress("upd10", [{ id: ID, attemptsIncrement: 1 }])));
    expect((await row("upd10"))?.attempts).toBe(8);
  });

  it("leaves no temporary files behind", async () => {
    await excel.createUser("upd11", "U");
    await excel.updateProgress("upd11", [{ id: ID, attemptsIncrement: 1 }]);
    const files = await fsp.readdir(`${excel.USERS_DIR}/upd11`);
    expect(files).toEqual(["progress.xlsx"]);
  });
});

describe("session log and new topics", () => {
  it("appends rows to the session log", async () => {
    await excel.createUser("log1", "L");
    await excel.appendSessionLog("log1", { topicId: "PY-BASIC-01", type: "quiz", summary: "int: passed", mistakes: "", agentNotes: "" });
    const sheet = (await openWorkbook("log1")).getWorksheet("SessionLog");
    const last = sheet?.getRow(sheet.rowCount);
    expect(last?.getCell(2).text).toBe("PY-BASIC-01");
    expect(last?.getCell(4).text).toBe("int: passed");
  });
});

describe("schema migration of a profile", () => {
  const ID = "PY-BASIC-01";

  it("changes nothing in a profile made from the current template, and nothing again the second time", async () => {
    await excel.createUser("mig1", "M");
    const first = await excel.migrateUserSchema("mig1");
    expect(first).toMatchObject({ addedTopics: [], updatedTopics: [], addedMetaFields: [], addedColumns: 0, removedTopics: [] });
    const size = (await fsp.stat(excel.userProgressPath("mig1"))).size;
    const second = await excel.migrateUserSchema("mig1");
    expect(second).toMatchObject({ addedTopics: [], updatedTopics: [], addedColumns: 0 });
    expect((await fsp.stat(excel.userProgressPath("mig1"))).size).toBe(size);
  });

  it("adds a curriculum topic that is missing from the file", async () => {
    await excel.createUser("mig2", "M");
    const workbook = await openWorkbook("mig2");
    const sheet = workbook.getWorksheet("Topics");
    if (!sheet) throw new Error("no Topics sheet");
    sheet.spliceRows(sheet.rowCount, 1);
    await workbook.xlsx.writeFile(excel.userProgressPath("mig2"));
    const before = (await excel.readProgress("mig2")).length;
    const result = await excel.migrateUserSchema("mig2");
    expect(result.addedTopics).toHaveLength(1);
    expect((await excel.readProgress("mig2")).length).toBe(before + 1);
  });

  it("restores what the plan owns but never overwrites what the student owns", async () => {
    await excel.createUser("mig3", "M");
    await excel.updateProgress("mig3", [
      { id: ID, status: "in_progress", attemptsIncrement: 3, difficultiesAdd: "my note", confirmedAspectsAdd: ["int"], score: 70 },
    ]);
    const workbook = await openWorkbook("mig3");
    const sheet = workbook.getWorksheet("Topics");
    if (!sheet) throw new Error("no Topics sheet");
    sheet.getCell("B2").value = "Edited category";
    await workbook.xlsx.writeFile(excel.userProgressPath("mig3"));
    const result = await excel.migrateUserSchema("mig3");
    expect(result.updatedTopics).toContain(ID);
    const topic = (await excel.readProgress("mig3")).find((r) => r.id === ID);
    expect(topic?.category).not.toBe("Edited category");
    expect(topic).toMatchObject({ status: "in_progress", attempts: 3, score: 70, confirmedAspects: ["int"] });
    expect(topic?.difficulties).toContain("my note");
  });

  it("adds a missing column header and a missing profile setting", async () => {
    await excel.createUser("mig4", "M");
    const workbook = await openWorkbook("mig4");
    const topics = workbook.getWorksheet("Topics");
    const meta = workbook.getWorksheet("Meta");
    if (!topics || !meta) throw new Error("sheets missing");
    topics.getRow(1).getCell(excel.TOPIC_COLUMN_DEFS.length).value = null;
    let lastSessionRow = 0;
    meta.eachRow((row, n) => {
      if (String(row.getCell(1).value) === "Last session") lastSessionRow = n;
    });
    meta.spliceRows(lastSessionRow, 1);
    await workbook.xlsx.writeFile(excel.userProgressPath("mig4"));
    const result = await excel.migrateUserSchema("mig4");
    expect(result.addedColumns).toBeGreaterThanOrEqual(1);
    expect(result.addedMetaFields).toHaveLength(1);
    const again = await excel.migrateUserSchema("mig4");
    expect(again).toMatchObject({ addedColumns: 0, addedMetaFields: [] });
  });

  it("moves shifted settings back and keeps a backup of the old file", async () => {
    await excel.createUser("mig5", "M", "English");
    const workbook = await openWorkbook("mig5");
    const meta = workbook.getWorksheet("Meta");
    if (!meta) throw new Error("no Meta sheet");
    const setField = (field: string, value: string | number) =>
      meta.eachRow((row) => {
        if (String(row.getCell(1).value) === field) row.getCell(2).value = value;
      });
    setField("Preferred pace", "Russian");
    setField("Learning language", "PY-BASIC-03");
    setField("Current topic (ID)", "2026-01-01T10:00:00.000Z");
    setField("Schema version", 1);
    await workbook.xlsx.writeFile(excel.userProgressPath("mig5"));
    await excel.migrateUserSchema("mig5");
    expect(await excel.getUserLanguage("mig5")).toBe("Russian");
    expect(await excel.getCurrentTopicId("mig5")).toBe("PY-BASIC-03");
    const files = await fsp.readdir(`${excel.USERS_DIR}/mig5`);
    expect(files).toContain("progress.xlsx.bak-v1");
  });
});

describe("covered parts, new topics and the next topic", () => {
  const ID = "PY-BASIC-01";

  it("marks facets covered once, without duplicates", async () => {
    await excel.createUser("cov1", "C");
    await excel.markFacetsCovered("cov1", ID, ["int", "float"]);
    await excel.markFacetsCovered("cov1", ID, ["INT", "str"]);
    await excel.markFacetsCovered("cov1", ID, []);
    await excel.markFacetsCovered("cov1", "NOPE-1", ["x"]);
    const row = (await excel.readProgress("cov1")).find((r) => r.id === ID);
    expect(row?.coveredAspects).toEqual(["int", "float", "str"]);
  });

  it("adds a topic to the Libraries sheet and refuses a duplicate id", async () => {
    await excel.createUser("add1", "A");
    const topic = {
      id: "LIB-TEST-99",
      category: "Test",
      topic: "A test topic",
      subtopic: "a, b",
      level: "beginner",
      prerequisites: [ID],
      officialDocsUrl: "https://example.org",
      priority: 999,
      targetSheet: "Libraries" as const,
    };
    await excel.addTopic("add1", topic);
    const row = (await excel.readProgress("add1")).find((r) => r.id === "LIB-TEST-99");
    expect(row).toMatchObject({ topic: "A test topic", prerequisites: [ID], status: "not_started", priority: 999 });
    await expect(excel.addTopic("add1", topic)).rejects.toThrow("already exists");
  });

  it("starts a new profile at the first topic and moves on after it is completed", async () => {
    await excel.createUser("next1", "N");
    expect(await excel.getNextTopicId("next1")).toBe(ID);
    const workbook = await openWorkbook("next1");
    const sheet = workbook.getWorksheet("Topics");
    if (!sheet) throw new Error("no Topics sheet");
    sheet.getCell("H2").value = "completed";
    await workbook.xlsx.writeFile(excel.userProgressPath("next1"));
    const next = await excel.getNextTopicId("next1");
    expect(next).not.toBe(ID);
    expect(next).toBeTruthy();
  });

  it("predicts a chain of next topics without repeating one", async () => {
    await excel.createUser("next2", "N");
    const ids = await excel.predictNextTopicIds("next2", ID, 3);
    expect(ids.length).toBeGreaterThan(0);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(ID);
  });
});
