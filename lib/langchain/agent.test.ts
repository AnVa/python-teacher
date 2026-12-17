import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  deleteThread: vi.fn(),
  getTuple: vi.fn(),
  createAgent: vi.fn((config: unknown) => ({ config })),
  chatOllama: vi.fn(),
  getUserLanguage: vi.fn(),
}));
vi.mock("@langchain/langgraph", () => ({
  MemorySaver: class {
    deleteThread = deps.deleteThread;
    getTuple = deps.getTuple;
  },
}));
vi.mock("@langchain/ollama", () => ({
  ChatOllama: class {
    constructor(options: unknown) {
      deps.chatOllama(options);
    }
  },
}));
vi.mock("langchain", () => ({ createAgent: deps.createAgent }));
vi.mock("@/lib/excel", () => ({ getUserLanguage: deps.getUserLanguage }));

beforeEach(() => {
  deps.deleteThread.mockReset().mockResolvedValue(undefined);
  deps.getTuple.mockReset();
  deps.createAgent.mockClear();
  deps.chatOllama.mockClear();
  deps.getUserLanguage.mockReset().mockResolvedValue("English");
});

describe("threads", () => {
  it("resetThread forgets one conversation, and does not mind when there is nothing to forget", async () => {
    const { resetThread } = await import("./agent");
    await resetThread("a");
    expect(deps.deleteThread).toHaveBeenCalledWith("a");
    deps.deleteThread.mockRejectedValue(new Error("none"));
    await expect(resetThread("b")).resolves.toBeUndefined();
  });

  it("rememberThread forgets the oldest conversations beyond the last forty", async () => {
    const { rememberThread } = await import("./agent");
    for (let i = 0; i < 40; i++) await rememberThread(`t${i}`);
    expect(deps.deleteThread).not.toHaveBeenCalled();
    await rememberThread("t40");
    expect(deps.deleteThread).toHaveBeenCalledTimes(1);
    expect(deps.deleteThread).toHaveBeenCalledWith("t0");
    // asking for a known thread again makes it the newest, so the next to go is t1, not it
    await rememberThread("t1");
    await rememberThread("t41");
    expect(deps.deleteThread).toHaveBeenLastCalledWith("t2");
  });

  it("capThread forgets a conversation only when it holds more messages than allowed", async () => {
    const { capThread } = await import("./agent");
    deps.getTuple.mockResolvedValue({ checkpoint: { channel_values: { messages: [1, 2, 3] } } });
    await capThread("c", 3);
    expect(deps.deleteThread).not.toHaveBeenCalled();
    await capThread("c", 2);
    expect(deps.deleteThread).toHaveBeenCalledWith("c");
  });

  it("capThread does nothing for an unknown thread or a storage failure", async () => {
    const { capThread } = await import("./agent");
    deps.getTuple
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ checkpoint: { channel_values: {} } })
      .mockRejectedValueOnce(new Error("x"));
    for (let i = 0; i < 3; i++) await capThread("c", 1);
    expect(deps.deleteThread).not.toHaveBeenCalled();
  });
});

describe("createTutorAgent", () => {
  const toolNames = (): string[] => (deps.createAgent.mock.calls[0][0] as { tools: { name: string }[] }).tools.map((t) => t.name);

  it("builds the agent in the language of the student with all the tools", async () => {
    const { createTutorAgent } = await import("./agent");
    await createTutorAgent("ann");
    expect(deps.getUserLanguage).toHaveBeenCalledWith("ann");
    expect(toolNames()).toHaveLength(5);
    expect(deps.chatOllama).toHaveBeenCalledWith(expect.objectContaining({ temperature: 0.4, think: false }));
  });

  it("keeps only the tools asked for, and none at all when the list is empty", async () => {
    const { createTutorAgent } = await import("./agent");
    await createTutorAgent("ann", { onlyTools: ["run_python"] });
    expect(toolNames()).toEqual(["run_python"]);
    deps.createAgent.mockClear();
    await createTutorAgent("ann", { onlyTools: [] });
    expect(toolNames()).toEqual([]);
  });

  it("lets one request turn thinking on", async () => {
    const { createTutorAgent } = await import("./agent");
    await createTutorAgent("ann", { think: true });
    expect(deps.chatOllama).toHaveBeenCalledWith(expect.objectContaining({ think: true }));
  });
});
