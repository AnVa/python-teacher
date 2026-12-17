import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  begin: vi.fn(),
  end: vi.fn(),
  suggestSolution: vi.fn(),
  generateSampleInputs: vi.fn(),
  verifyLessonBlocks: vi.fn(),
  repairMarkdownCode: vi.fn(),
  readProgress: vi.fn(),
  translateTopicHeader: vi.fn(),
  getOrCreateFacetPlan: vi.fn(),
  modelStatus: vi.fn(),
  logEvent: vi.fn(),
  ensureDependencies: vi.fn(),
  createSession: vi.fn(),
  writeInput: vi.fn(),
  stopSession: vi.fn(),
}));
// The cache has its own tests: here every request reaches the (mocked) check.
vi.mock("@/lib/lesson/verify-cache", () => ({ verifyOnce: (_blocks: unknown, _scope: string, verify: () => unknown) => verify() }));
vi.mock("@/lib/ollama/priority", () => ({ beginChatTurn: deps.begin, endChatTurn: deps.end }));
vi.mock("@/lib/langchain/exercise-solution", () => ({ suggestSolution: deps.suggestSolution }));
vi.mock("@/lib/langchain/sample-inputs", () => ({ generateSampleInputs: deps.generateSampleInputs }));
vi.mock("@/lib/lesson/verify", () => ({ verifyLessonBlocks: deps.verifyLessonBlocks, repairMarkdownCode: deps.repairMarkdownCode }));
vi.mock("@/lib/excel", () => ({ readProgress: deps.readProgress, userSlugValid: (s: string) => /^[a-z0-9-]{1,64}$/.test(s) }));
vi.mock("@/lib/lesson/topic-i18n", () => ({ translateTopicHeader: deps.translateTopicHeader }));
vi.mock("@/lib/langchain/topic-plan", () => ({ getOrCreateFacetPlan: deps.getOrCreateFacetPlan }));
vi.mock("@/lib/ollama/status", () => ({ modelStatus: deps.modelStatus, modelProblem: () => null }));
vi.mock("@/lib/langchain/agent", () => ({
  OLLAMA_BASE_URL: "http://ollama",
  OLLAMA_MODEL: "test-model",
  OLLAMA_KEEP_ALIVE: "10m",
  OLLAMA_NUM_CTX: 8192,
}));
vi.mock("@/lib/logging/activity-log", () => ({ logEvent: deps.logEvent }));
vi.mock("@/lib/python/packages", () => ({
  ensureDependencies: deps.ensureDependencies,
  describeNotice: (n: { kind: string; name: string }) => `${n.kind}: ${n.name}`,
}));
vi.mock("@/lib/python/session", () => ({ createSession: deps.createSession, writeInput: deps.writeInput, stopSession: deps.stopSession }));

const post = (path: string, body: unknown) =>
  new NextRequest(`http://localhost:3000${path}`, {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
const get = (path: string) => new NextRequest(`http://localhost:3000${path}`);

beforeEach(() => {
  for (const mock of Object.values(deps)) mock.mockReset();
  deps.readProgress.mockResolvedValue([{ id: "PY-1", topic: "Loops", subtopic: "for" }]);
  deps.ensureDependencies.mockResolvedValue([]);
});

describe("routes that keep the model for themselves while they work", () => {
  const cases = [
    {
      name: "suggest-solution",
      route: () => import("./suggest-solution/route"),
      body: { instructions: "task", starterCode: "x = 1" },
      ok: deps.suggestSolution,
      result: { code: "x = 1", confirmed: true },
      bad: [{}, { instructions: 5 }, "nope"],
    },
    {
      name: "sample-inputs",
      route: () => import("./sample-inputs/route"),
      body: { code: "input()", instructions: "ask" },
      ok: deps.generateSampleInputs,
      result: ["Ann"],
      bad: [{}, { code: 5 }, "nope"],
    },
    {
      name: "verify-blocks",
      route: () => import("./verify-blocks/route"),
      body: { topicId: "PY-1", blocks: [], user: "ann" },
      ok: deps.verifyLessonBlocks,
      result: { blocks: [], changed: false },
      bad: [{}, { topicId: "PY-1" }, { blocks: [] }, "nope"],
    },
    {
      name: "verify-markdown",
      route: () => import("./verify-markdown/route"),
      body: { markdown: "text" },
      ok: deps.repairMarkdownCode,
      result: { markdown: "text", changed: false },
      bad: [{}, { markdown: 5 }, "nope"],
    },
  ];

  for (const c of cases) {
    it(`${c.name}: answers with the result, and holds the model only while working`, async () => {
      c.ok.mockResolvedValue(c.result);
      const { POST } = await c.route();
      const response = await POST(post(`/api/${c.name}`, c.body));
      expect(response.status).toBe(200);
      expect(deps.begin).toHaveBeenCalledTimes(1);
      expect(deps.end).toHaveBeenCalledTimes(1);
    });

    it(`${c.name}: refuses a bad request without touching the model`, async () => {
      const { POST } = await c.route();
      for (const bad of c.bad) expect((await POST(post(`/api/${c.name}`, bad))).status).toBe(400);
      expect(deps.begin).not.toHaveBeenCalled();
      expect(c.ok).not.toHaveBeenCalled();
    });

    it(`${c.name}: gives the model back when the work fails`, async () => {
      c.ok.mockRejectedValue(new Error("boom"));
      const { POST } = await c.route();
      await expect(POST(post(`/api/${c.name}`, c.body))).rejects.toThrow("boom");
      expect(deps.end).toHaveBeenCalledTimes(1);
    });
  }

  it("suggest-solution passes the starter code on, and sample-inputs an empty task when there is none", async () => {
    deps.suggestSolution.mockResolvedValue(null);
    deps.generateSampleInputs.mockResolvedValue([]);
    const { POST: suggest } = await import("./suggest-solution/route");
    const { POST: inputs } = await import("./sample-inputs/route");
    await suggest(post("/api/suggest-solution", { instructions: "task", starterCode: "x = 1" }));
    await suggest(post("/api/suggest-solution", { instructions: "task", starterCode: 5 }));
    await inputs(post("/api/sample-inputs", { code: "y" }));
    expect(deps.suggestSolution.mock.calls).toEqual([
      [{ instructions: "task", starterCode: "x = 1" }],
      [{ instructions: "task", starterCode: undefined }],
    ]);
    expect(deps.generateSampleInputs).toHaveBeenCalledWith("y", "");
  });

  it("verify-blocks passes the user only when it is a string", async () => {
    deps.verifyLessonBlocks.mockResolvedValue({ blocks: [], changed: false });
    const { POST } = await import("./verify-blocks/route");
    await POST(post("/api/verify-blocks", { topicId: "PY-1", blocks: [], user: 5 }));
    expect(deps.verifyLessonBlocks).toHaveBeenCalledWith([], "PY-1", undefined);
  });
});

describe("/api/model-status", () => {
  it("answers with the status and the problem for the home page", async () => {
    deps.modelStatus.mockResolvedValue({ loaded: true, ollamaDown: false, missing: false });
    const { GET } = await import("./model-status/route");
    expect(await (await GET()).json()).toEqual({ loaded: true, ollamaDown: false, missing: false, problem: null });
  });

  it("starts loading a model that is not loaded, once, with the app's own settings", async () => {
    vi.resetModules();
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    deps.modelStatus.mockResolvedValue({ loaded: false, ollamaDown: false, missing: false });
    const { POST } = await import("./model-status/route");
    expect((await (await POST()).json()).warming).toBe(true);
    expect((await (await POST()).json()).warming).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://ollama/api/generate");
    expect(JSON.parse(init.body as string)).toEqual({ model: "test-model", keep_alive: "10m", options: { num_ctx: 8192 } });
    vi.unstubAllGlobals();
  });

  it("does not try to load a model that is loaded, missing, or when Ollama is down", async () => {
    vi.resetModules();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { POST } = await import("./model-status/route");
    for (const status of [
      { loaded: true, ollamaDown: false, missing: false },
      { loaded: false, ollamaDown: true, missing: false },
      { loaded: false, ollamaDown: false, missing: true },
    ]) {
      deps.modelStatus.mockResolvedValue(status);
      expect((await (await POST()).json()).warming).toBe(false);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("logs when the loading ends, and can start again afterwards", async () => {
    vi.resetModules();
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    deps.modelStatus.mockResolvedValue({ loaded: false, ollamaDown: false, missing: false });
    const { POST } = await import("./model-status/route");
    await POST();
    await vi.waitFor(() => expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("loaded in"), "success"));
    await POST();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    vi.unstubAllGlobals();
  });

  it("logs a failed loading", async () => {
    vi.resetModules();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new Error("refused")))
    );
    deps.modelStatus.mockResolvedValue({ loaded: false, ollamaDown: false, missing: false });
    const { POST } = await import("./model-status/route");
    await POST();
    await vi.waitFor(() => expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("failed to load: refused"), "error"));
    vi.unstubAllGlobals();
  });
});

describe("/api/topic-header and /api/topic-plan", () => {
  it("topic-header: translates the title of the topic into the language asked for", async () => {
    deps.translateTopicHeader.mockResolvedValue({ topic: "Циклы", subtopic: "for" });
    const { GET } = await import("./topic-header/route");
    const response = await GET(get("/api/topic-header?user=ann&topic=PY-1&language=Russian"));
    expect(await response.json()).toEqual({ topic: "Циклы", subtopic: "for" });
    expect(deps.translateTopicHeader).toHaveBeenCalledWith(expect.objectContaining({ id: "PY-1" }), "Russian");
  });

  it("topic-header: asks for English when no language is given, and refuses bad parameters, unknown topics and profiles", async () => {
    deps.translateTopicHeader.mockResolvedValue({ topic: "t", subtopic: "s" });
    const { GET } = await import("./topic-header/route");
    await GET(get("/api/topic-header?user=ann&topic=PY-1"));
    expect(deps.translateTopicHeader).toHaveBeenCalledWith(expect.anything(), "English");
    expect((await GET(get("/api/topic-header?topic=PY-1"))).status).toBe(400);
    expect((await GET(get("/api/topic-header?user=../x&topic=PY-1"))).status).toBe(400);
    expect((await GET(get("/api/topic-header?user=ann"))).status).toBe(400);
    expect((await GET(get("/api/topic-header?user=ann&topic=NOPE"))).status).toBe(404);
    deps.readProgress.mockRejectedValue(new Error("no file"));
    expect((await GET(get("/api/topic-header?user=ann&topic=PY-1"))).status).toBe(404);
  });

  it("topic-plan: returns the plan of the topic", async () => {
    deps.getOrCreateFacetPlan.mockResolvedValue(["a", "b"]);
    const { GET } = await import("./topic-plan/route");
    expect(await (await GET(get("/api/topic-plan?user=ann&topic=PY-1"))).json()).toEqual({ plan: ["a", "b"] });
  });

  it("topic-plan: gives an empty plan for an unknown topic or profile, and refuses bad parameters", async () => {
    const { GET } = await import("./topic-plan/route");
    expect(await (await GET(get("/api/topic-plan?user=ann&topic=NOPE"))).json()).toEqual({ plan: [] });
    deps.readProgress.mockRejectedValue(new Error("no file"));
    expect(await (await GET(get("/api/topic-plan?user=ann&topic=PY-1"))).json()).toEqual({ plan: [] });
    expect((await GET(get("/api/topic-plan?user=ann"))).status).toBe(400);
    expect((await GET(get("/api/topic-plan?user=BAD&topic=PY-1"))).status).toBe(400);
  });
});

describe("/api/py-session (start, input, stop)", () => {
  it("start: opens a session and reports the packages that were installed on the way", async () => {
    deps.ensureDependencies.mockResolvedValue([{ kind: "installed", name: "numpy" }]);
    deps.createSession.mockResolvedValue("run-1");
    const { POST } = await import("./py-session/start/route");
    expect(await (await POST(post("/api/py-session/start", { code: "import numpy" }))).json()).toEqual({
      runId: "run-1",
      notices: ["installed: numpy"],
    });
    expect(deps.logEvent).toHaveBeenCalledWith("installed: numpy", "success");
  });

  it("start: refuses missing, empty and over-long code, and starts nothing", async () => {
    const { POST } = await import("./py-session/start/route");
    for (const body of [{}, { code: "" }, { code: 5 }, { code: "x".repeat(20_001) }, "nope"]) {
      expect((await POST(post("/api/py-session/start", body))).status).toBe(400);
    }
    expect(deps.createSession).not.toHaveBeenCalled();
  });

  it("input: passes the text on to the running program", async () => {
    deps.writeInput.mockReturnValue(true);
    const { POST } = await import("./py-session/input/route");
    expect(await (await POST(post("/api/py-session/input", { runId: "r", text: "Ann" }))).json()).toEqual({ ok: true });
    expect(deps.writeInput).toHaveBeenCalledWith("r", "Ann");
    deps.writeInput.mockReturnValue(false);
    expect(await (await POST(post("/api/py-session/input", { runId: "gone", text: "x" }))).json()).toEqual({ ok: false });
  });

  it("input: refuses a request without the run or the text, and an empty line is fine", async () => {
    const { POST } = await import("./py-session/input/route");
    for (const body of [{}, { runId: "r" }, { text: "x" }, { runId: 1, text: "x" }])
      expect((await POST(post("/api/py-session/input", body))).status).toBe(400);
    deps.writeInput.mockReturnValue(true);
    expect((await POST(post("/api/py-session/input", { runId: "r", text: "" }))).status).toBe(200);
  });

  it("stop: stops the program, and refuses a request without the run", async () => {
    deps.stopSession.mockReturnValue(true);
    const { POST } = await import("./py-session/stop/route");
    expect(await (await POST(post("/api/py-session/stop", { runId: "r" }))).json()).toEqual({ ok: true });
    expect((await POST(post("/api/py-session/stop", {}))).status).toBe(400);
  });
});
