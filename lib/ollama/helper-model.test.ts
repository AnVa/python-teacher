import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ chatOllama: vi.fn(), logEvent: vi.fn() }));
vi.mock("@langchain/ollama", () => ({
  ChatOllama: class {
    options: Record<string, unknown>;
    constructor(options: Record<string, unknown>) {
      this.options = options;
      deps.chatOllama(options);
    }
  },
}));
vi.mock("../logging/activity-log", () => ({ logEvent: deps.logEvent }));

type Callbacks = {
  handleChatModelStart: (llm: unknown, messages: { content: unknown }[][], runId: string) => void;
  handleLLMEnd: (output: { generations: { text: string }[][] }, runId: string) => void;
  handleLLMError: (err: unknown, runId: string) => void;
};

beforeEach(() => {
  deps.chatOllama.mockClear();
  deps.logEvent.mockReset();
});

describe("createHelperModel", () => {
  async function make(label?: string, options?: { format?: string | Record<string, unknown>; maxTokens?: number }) {
    const { createHelperModel } = await import("./config");
    createHelperModel(label, options);
    const settings = deps.chatOllama.mock.calls.at(-1)?.[0] as Record<string, unknown> & { callbacks: Callbacks[] };
    return { settings, callbacks: settings.callbacks[0] };
  }

  it("is deterministic and never thinks, with the app's own connection settings", async () => {
    const { settings } = await make();
    const config = await import("./config");
    expect(settings).toMatchObject({
      temperature: 0,
      think: false,
      baseUrl: config.OLLAMA_BASE_URL,
      model: config.OLLAMA_MODEL,
      numCtx: config.OLLAMA_NUM_CTX,
    });
    expect(settings).not.toHaveProperty("format");
    expect(settings).not.toHaveProperty("numPredict");
  });

  it("passes the output format and the token ceiling when they are asked for", async () => {
    const { settings } = await make("x", { format: { type: "object" }, maxTokens: 50 });
    expect(settings).toMatchObject({ format: { type: "object" }, numPredict: 50 });
  });

  it("logs the request with its label and size, shortening a long one", async () => {
    const { callbacks } = await make("quiz check");
    callbacks.handleChatModelStart(null, [[{ content: "short" }, { content: [{ type: "text" }] }]], "r1");
    expect(deps.logEvent.mock.calls[0][0]).toMatch(/\[quiz check\] request \(\d+ chars\):\nshort\n\[\{"type":"text"\}\]$/);
    callbacks.handleChatModelStart(null, [[{ content: "y".repeat(2500) }]], "r2");
    expect(deps.logEvent.mock.calls[1][0]).toContain("request (2500 chars)");
    expect(deps.logEvent.mock.calls[1][0].endsWith("\n…")).toBe(true);
  });

  it("logs the reply with the time it took, and a failure as an error", async () => {
    vi.useFakeTimers();
    try {
      const { callbacks } = await make("helper");
      callbacks.handleChatModelStart(null, [[{ content: "p" }]], "r1");
      vi.advanceTimersByTime(2500);
      callbacks.handleLLMEnd({ generations: [[{ text: "a" }, { text: "b" }]] }, "r1");
      expect(deps.logEvent).toHaveBeenLastCalledWith("🤖 [helper] reply in 2.5s:\na\nb", "success");
      callbacks.handleLLMEnd({ generations: [[{ text: "c" }]] }, "unknown");
      expect(deps.logEvent).toHaveBeenLastCalledWith("🤖 [helper] reply in 0.0s:\nc", "success");
      callbacks.handleLLMError(new Error("boom"), "r1");
      expect(deps.logEvent).toHaveBeenLastCalledWith("🤖 [helper] failed: boom", "error");
      callbacks.handleLLMError("plain", "r1");
      expect(deps.logEvent).toHaveBeenLastCalledWith("🤖 [helper] failed: plain", "error");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("modelStatus", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const models = (...names: string[]) => ({ models: names.map((name) => ({ name, model: name })) });

  async function status(fetchImpl: (url: string) => Promise<Response>) {
    vi.resetModules();
    vi.stubGlobal("fetch", vi.fn(fetchImpl));
    const [{ modelStatus }, { OLLAMA_MODEL }] = await Promise.all([import("./status"), import("./config")]);
    return { result: await modelStatus(), model: OLLAMA_MODEL };
  }

  it("is loaded when the model is running", async () => {
    const { model } = await status(async () => answer({}));
    const { result } = await status(async () => answer(models(model)));
    expect(result).toEqual({ loaded: true, ollamaDown: false, missing: false });
  });

  it("is not loaded but installed when it is only among the downloaded models", async () => {
    const { model } = await status(async () => answer({}));
    const { result } = await status(async (url) => answer(url.endsWith("/ps") ? models("other") : models(model)));
    expect(result).toEqual({ loaded: false, ollamaDown: false, missing: false });
  });

  it("is missing when it was never pulled", async () => {
    const { result } = await status(async (url) => answer(url.endsWith("/ps") ? {} : models("other")));
    expect(result).toEqual({ loaded: false, ollamaDown: false, missing: true });
  });

  it("is down when Ollama does not answer or answers with an error", async () => {
    expect((await status(async () => Promise.reject(new Error("refused")))).result).toEqual({
      loaded: false,
      ollamaDown: true,
      missing: false,
    });
    expect((await status(async () => answer({}, 500))).result.ollamaDown).toBe(true);
  });
});
