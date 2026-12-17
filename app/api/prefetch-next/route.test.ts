import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  logEvent: vi.fn(),
  getUserLanguage: vi.fn(),
  predictNextTopicIds: vi.fn(),
  readProgress: vi.fn(),
  syncCoveredAspects: vi.fn(),
  createTutorAgent: vi.fn(),
  generateMissingExercise: vi.fn(),
  getOrCreateFacetPlan: vi.fn(),
  getLessonState: vi.fn(),
  saveLessonState: vi.fn(),
  isChatActive: vi.fn(),
  registerPrefetchAbort: vi.fn(),
  recordTopicText: vi.fn(),
  stream: vi.fn(),
}));
vi.mock("@/lib/logging/activity-log", () => ({ logEvent: deps.logEvent }));
vi.mock("@/lib/excel", () => ({
  getUserLanguage: deps.getUserLanguage,
  predictNextTopicIds: deps.predictNextTopicIds,
  readProgress: deps.readProgress,
  syncCoveredAspects: deps.syncCoveredAspects,
  userSlugValid: (s: string) => /^[a-z0-9-]+$/.test(s),
}));
vi.mock("@/lib/langchain/agent", () => ({ AGENT_RECURSION_LIMIT: 50, createTutorAgent: deps.createTutorAgent }));
vi.mock("@/lib/langchain/exercise-guard", () => ({ generateMissingExercise: deps.generateMissingExercise }));
vi.mock("@/lib/langchain/topic-plan", () => ({ getOrCreateFacetPlan: deps.getOrCreateFacetPlan }));
vi.mock("@/lib/lesson/state", () => ({
  getLessonState: deps.getLessonState,
  lessonStateKey: (u: string, t: string) => `${u}:${t}`,
  saveLessonState: deps.saveLessonState,
}));
vi.mock("@/lib/ollama/priority", () => ({ isChatActive: deps.isChatActive, registerPrefetchAbort: deps.registerPrefetchAbort }));
vi.mock("@/lib/lesson/topic-coverage", () => ({ recordTopicText: deps.recordTopicText }));

import { POST } from "./route";

const request = (body: unknown) =>
  new NextRequest("http://localhost:3000/api/prefetch-next", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const fresh = (id: string, extra = {}) => ({ id, topic: `Topic ${id}`, subtopic: "a, b", status: "not_started", attempts: 0, ...extra });
const ai = (content: string) => [{ getType: () => "ai", content }, {}];
const streamOf = (...chunks: unknown[]) => ({
  async *[Symbol.asyncIterator]() {
    for (const chunk of chunks) yield chunk;
  },
});

beforeEach(() => {
  for (const mock of Object.values(deps)) mock.mockReset();
  deps.predictNextTopicIds.mockResolvedValue(["T2"]);
  deps.readProgress.mockResolvedValue([fresh("T2")]);
  deps.getUserLanguage.mockResolvedValue("English");
  deps.getOrCreateFacetPlan.mockResolvedValue(["first", "second"]);
  deps.isChatActive.mockReturnValue(false);
  deps.getLessonState.mockReturnValue(null);
  deps.createTutorAgent.mockResolvedValue({ stream: deps.stream });
  deps.stream.mockResolvedValue(streamOf(ai('Theory text.\n\n```exercise\n{"instructions":"Do"}\n```')));
});

describe("POST /api/prefetch-next: the request", () => {
  it("refuses a bad body, a bad profile name and a missing topic", async () => {
    for (const body of ["nope", {}, { user: "ann" }, { user: "../x", currentTopicId: "T1" }, { currentTopicId: "T1" }]) {
      expect((await POST(request(body))).status).toBe(400);
    }
  });

  it("skips when there is no forecast, also when the forecast fails", async () => {
    deps.predictNextTopicIds.mockResolvedValueOnce([]);
    expect(await (await POST(request({ user: "ann", currentTopicId: "T1" }))).json()).toEqual({ skipped: true, reason: "no forecast" });
    deps.predictNextTopicIds.mockRejectedValueOnce(new Error("x"));
    expect((await (await POST(request({ user: "ann", currentTopicId: "T1" }))).json()).skipped).toBe(true);
  });

  it("reports a predicted topic that is not in the table", async () => {
    deps.readProgress.mockResolvedValue([]);
    const body = await (await POST(request({ user: "ann", currentTopicId: "T1" }))).json();
    expect(body.results).toEqual([{ id: "T2", warmed: false, reason: "topic not found" }]);
  });

  it("warms the topics one after another", async () => {
    deps.predictNextTopicIds.mockResolvedValue(["T2", "T3"]);
    deps.readProgress.mockResolvedValue([fresh("T2"), fresh("T3")]);
    const body = await (await POST(request({ user: "ann", currentTopicId: "T1" }))).json();
    expect(body.predictedIds).toEqual(["T2", "T3"]);
    expect(body.results.map((r: { warmed: boolean }) => r.warmed)).toEqual([true, true]);
    expect(deps.predictNextTopicIds).toHaveBeenCalledWith("ann", "T1", 2);
  });
});

describe("POST /api/prefetch-next: a topic that is not warmed", () => {
  const run = async () => (await (await POST(request({ user: "ann", currentTopicId: "T1" }))).json()).results[0];

  it("is left alone when it is already warm", async () => {
    deps.getLessonState.mockReturnValue({ blocks: [] });
    expect(await run()).toEqual({ id: "T2", warmed: false, reason: "already warm" });
  });

  it("is left alone when it was touched, or the student is chatting right now", async () => {
    deps.readProgress.mockResolvedValue([fresh("T2", { status: "in_progress" })]);
    expect((await run()).reason).toBe("topic is not fresh");
    deps.readProgress.mockResolvedValue([fresh("T2", { attempts: 1 })]);
    expect((await run()).reason).toBe("topic is not fresh");
    deps.readProgress.mockResolvedValue([fresh("T2")]);
    deps.isChatActive.mockReturnValue(true);
    expect((await run()).reason).toBe("student is currently active");
    expect(deps.createTutorAgent).not.toHaveBeenCalled();
  });

  it("is not started twice at the same time", async () => {
    let release: () => void = () => {};
    deps.stream.mockImplementation(
      () =>
        new Promise((resolve) => {
          release = () => resolve(streamOf(ai("text ```exercise\n{}\n```")));
        })
    );
    const first = POST(request({ user: "ann", currentTopicId: "T1" }));
    await vi.waitFor(() => expect(deps.stream).toHaveBeenCalled());
    const second = await (await POST(request({ user: "ann", currentTopicId: "T1" }))).json();
    expect(second.results[0].reason).toBe("already running");
    release();
    expect((await (await first).json()).results[0].warmed).toBe(true);
  });

  it("is not saved when the model gives nothing", async () => {
    deps.stream.mockResolvedValue(streamOf(ai("  "), [{ getType: () => "tool", content: "x" }, {}]));
    expect((await run()).reason).toBe("empty reply");
    expect(deps.saveLessonState).not.toHaveBeenCalled();
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("empty model reply"), "error");
  });

  it("reports an error of the model, and always frees the slot", async () => {
    deps.stream.mockRejectedValue(new Error("model down"));
    expect(await run()).toEqual({ id: "T2", warmed: false, reason: "model down" });
    expect(deps.registerPrefetchAbort).toHaveBeenLastCalledWith(null);
    deps.stream.mockResolvedValue(streamOf(ai("ok ```exercise\n{}\n```")));
    expect((await run()).warmed).toBe(true);
  });

  it("is dropped without error when a chat turn aborts it", async () => {
    deps.stream.mockImplementation(async () => {
      (deps.registerPrefetchAbort.mock.calls[0][0] as AbortController).abort();
      throw new Error("aborted");
    });
    expect((await run()).reason).toBe("interrupted by an active chat");
    expect(deps.logEvent).not.toHaveBeenCalledWith(expect.anything(), "error");
  });
});

describe("POST /api/prefetch-next: a topic that is warmed", () => {
  const run = async () => (await (await POST(request({ user: "ann", currentTopicId: "T1" }))).json()).results[0];

  it("saves the first facet of the plan, with the rest of the plan to follow, and does not mark it covered", async () => {
    expect(await run()).toEqual({ id: "T2", warmed: true });
    expect(deps.createTutorAgent).toHaveBeenCalledWith("ann", { onlyTools: [] });
    const [key, blocks, index, plan] = deps.saveLessonState.mock.calls[0];
    expect([key, index, plan]).toEqual(["ann:T2", 0, { plan: ["first", "second"], planIndex: 1 }]);
    expect(blocks.length).toBeGreaterThan(0);
    expect(deps.recordTopicText).toHaveBeenCalledWith("ann", "T2", expect.stringContaining("Theory text."));
    expect(deps.syncCoveredAspects).not.toHaveBeenCalled();
    const [{ messages }, options] = deps.stream.mock.calls[0];
    expect(messages[0].content).toContain('facet "first"');
    expect(messages[0].content).toContain("Taught LATER");
    expect(options.configurable.thread_id).toBe("ann:T2#first");
  });

  it("asks for the whole topic when there is no plan, marks it covered, and keeps all tools", async () => {
    deps.getOrCreateFacetPlan.mockResolvedValue([]);
    await run();
    expect(deps.createTutorAgent).toHaveBeenCalledWith("ann", { onlyTools: undefined });
    expect(deps.saveLessonState.mock.calls[0][3]).toBeUndefined();
    expect(deps.syncCoveredAspects).toHaveBeenCalledWith("ann", "T2");
    expect(deps.stream.mock.calls[0][0].messages[0].content).toContain("Let's start the topic");
    expect(deps.stream.mock.calls[0][1].configurable.thread_id).toBe("ann:T2");
    expect(deps.generateMissingExercise).not.toHaveBeenCalled();
  });

  it("adds an exercise when the reply has none", async () => {
    deps.stream.mockResolvedValue(streamOf(ai("Only theory.")));
    deps.generateMissingExercise.mockResolvedValue('```exercise\n{"instructions":"Write it"}\n```');
    await run();
    expect(deps.saveLessonState.mock.calls[0][1].some((b: { kind: string }) => b.kind === "exercise")).toBe(true);
    deps.saveLessonState.mockClear();
    deps.generateMissingExercise.mockResolvedValue(null);
    await run();
    expect(deps.saveLessonState).toHaveBeenCalled();
  });

  it("keeps a plan of one facet without the 'taught later' note", async () => {
    deps.getOrCreateFacetPlan.mockResolvedValue(["only"]);
    await run();
    expect(deps.stream.mock.calls[0][0].messages[0].content).not.toContain("Taught LATER");
  });
});
