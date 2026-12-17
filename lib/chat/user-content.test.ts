import { beforeEach, describe, expect, it, vi } from "vitest";
import { languageNote } from "@/lib/langchain/prompts/context";
import { buildUserContent } from "./user-content";

const deps = vi.hoisted(() => ({
  readProgress: vi.fn(),
  getUserLanguage: vi.fn(),
  runPythonCode: vi.fn(),
  readDocsText: vi.fn(),
  logEvent: vi.fn(),
}));
vi.mock("@/lib/logging/activity-log", () => ({ logEvent: deps.logEvent }));
vi.mock("@/lib/excel", () => ({ readProgress: deps.readProgress, getUserLanguage: deps.getUserLanguage }));
vi.mock("@/lib/python/runner", () => ({ runPythonCode: deps.runPythonCode }));
vi.mock("@/lib/langchain/tools/web-tools", () => ({ readDocsText: deps.readDocsText }));

const row = (id: string, priority: number, extra = {}) => ({
  id,
  topic: `Topic ${id}`,
  subtopic: "a, b",
  category: "Basics",
  priority,
  status: "not_started",
  facetPlan: ["first", "second"],
  officialDocsUrl: "https://docs.python.org/3/tutorial/",
  ...extra,
});
const ctx = { user: "ann", topicId: "T1", isLessonStep: false };

beforeEach(() => {
  for (const mock of Object.values(deps)) mock.mockReset();
  deps.readProgress.mockResolvedValue([
    row("T1", 1),
    row("T2", 2),
    row("T3", 3, { status: "completed" }),
    row("T4", 4, { category: "Other" }),
  ]);
  deps.getUserLanguage.mockResolvedValue("Russian");
  deps.runPythonCode.mockResolvedValue({ exitCode: 0, stdout: "42\n", stderr: "", skipped: false });
});

describe("buildUserContent", () => {
  it("is the message and the reminder of the language when there is no context", async () => {
    const text = await buildUserContent({ user: "ann", message: "Hi" }, ctx);
    expect(text).toBe(`Hi\n\n${languageNote("Russian").trimStart()}`);
  });

  it("falls back to English when the language cannot be read", async () => {
    deps.getUserLanguage.mockRejectedValue(new Error("no file"));
    expect(await buildUserContent({ user: "ann", message: "Hi" }, ctx)).toContain("in English,");
  });

  it("puts what the student sees, the code and the last run before the message", async () => {
    const text = await buildUserContent(
      {
        user: "ann",
        message: "Why?",
        context: {
          topicId: "T1",
          screenContent: "Lesson text",
          codeBuffer: "x = 1",
          lastRunResult: { stdout: "o", stderr: "", exitCode: 0 },
        },
      },
      { ...ctx, topicId: undefined }
    );
    expect(text).toMatch(
      /^\[What the student currently sees\]\nCurrent topic: T1\n\nWhat the student is currently looking at on screen:\nLesson text/
    );
    expect(text).toContain("x = 1");
    expect(text).toContain("Result of the last run: exit_code=0");
    expect(text).toContain("[Student's message]\nWhy?");
  });

  it("runs code that was asked about in free chat and was not run yet, but not code that waits for input", async () => {
    const free = { isFreeChat: true, codeBuffer: "print(42)" };
    const text = await buildUserContent({ user: "ann", message: "m", context: free }, { ...ctx, topicId: undefined });
    expect(deps.runPythonCode).toHaveBeenCalledWith("print(42)");
    expect(text).toContain("Result of running exactly this code just now: exit_code=0");
    deps.runPythonCode.mockClear();
    await buildUserContent({ user: "ann", message: "m", context: { ...free, codeBuffer: "input()" } }, { ...ctx, topicId: undefined });
    await buildUserContent(
      { user: "ann", message: "m", context: { ...free, lastRunResult: { stdout: "", stderr: "", exitCode: 0 } } },
      { ...ctx, topicId: undefined }
    );
    expect(deps.runPythonCode).not.toHaveBeenCalled();
  });

  it("goes on without the run when running fails or there is no sandbox", async () => {
    const free = { isFreeChat: true, codeBuffer: "print(1)" };
    deps.runPythonCode.mockRejectedValueOnce(new Error("boom")).mockResolvedValueOnce({ skipped: true });
    for (let i = 0; i < 2; i++) {
      const text = await buildUserContent({ user: "ann", message: "m", context: free }, { ...ctx, topicId: undefined });
      expect(text).not.toContain("just now");
    }
  });

  it("for a review, lists the topics that come later and are not completed, the same category first", async () => {
    const text = await buildUserContent({ user: "ann", message: "m", context: { codeBuffer: "x = 1", topicId: "T1" } }, ctx);
    expect(text).toContain("[Topics the student has NOT studied yet (taught later)]");
    expect(text).toContain("- Topic T2:");
    expect(text).toContain("- Topic T4:");
    expect(text).not.toContain("- Topic T3:");
    expect(text).not.toContain("- Topic T1:");
  });

  it("does not list later topics in free chat, for an unknown topic, or when the file cannot be read", async () => {
    const base = { user: "ann", message: "m" };
    expect(await buildUserContent({ ...base, context: { codeBuffer: "x", isFreeChat: true } }, ctx)).not.toContain("NOT studied");
    expect(await buildUserContent({ ...base, context: { codeBuffer: "x" } }, { ...ctx, topicId: "NOPE" })).not.toContain("NOT studied");
    deps.readProgress.mockRejectedValue(new Error("no file"));
    expect(await buildUserContent({ ...base, context: { codeBuffer: "x" } }, ctx)).not.toContain("NOT studied");
  });

  it("adds the local docs for the first facet of a lesson step, and only for it", async () => {
    deps.readDocsText.mockResolvedValue({ local: true, text: "DOCS TEXT" });
    const lesson = { ...ctx, isLessonStep: true };
    const text = await buildUserContent({ user: "ann", message: "m" }, { ...lesson, facet: "first" });
    expect(text).toContain("DOCS TEXT");
    expect(deps.readDocsText).toHaveBeenCalledWith("https://docs.python.org/3/tutorial/", 500);
    expect(await buildUserContent({ user: "ann", message: "m" }, { ...lesson, facet: "second" })).not.toContain("DOCS TEXT");
  });

  it("takes the first facet from the subtopic when there is no plan", async () => {
    deps.readProgress.mockResolvedValue([row("T1", 1, { facetPlan: [], subtopic: "alpha, beta" })]);
    deps.readDocsText.mockResolvedValue({ local: true, text: "DOCS" });
    expect(await buildUserContent({ user: "ann", message: "m" }, { ...ctx, isLessonStep: true, facet: "alpha" })).toContain("DOCS");
  });

  it("does not use docs that came from the network, or missing ones, and survives their failure", async () => {
    const lesson = { ...ctx, isLessonStep: true, facet: "first" };
    deps.readDocsText
      .mockResolvedValueOnce({ local: false, text: "WEB" })
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("x"));
    for (let i = 0; i < 3; i++)
      expect(await buildUserContent({ user: "ann", message: "m" }, lesson)).not.toMatch(/WEB|Background reference/);
    deps.readProgress.mockResolvedValue([row("T1", 1, { officialDocsUrl: "" })]);
    await buildUserContent({ user: "ann", message: "m" }, lesson);
    expect(deps.readDocsText).toHaveBeenCalledTimes(3);
  });

  it("logs a failure to read the topic and still answers", async () => {
    deps.readProgress.mockRejectedValue(new Error("no file"));
    const text = await buildUserContent({ user: "ann", message: "m" }, { ...ctx, isLessonStep: true, facet: "first" });
    expect(text).toContain("m");
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("reading the topic"), "error");
  });
});
