import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({
  logEvent: vi.fn(),
  clearHistory: vi.fn(),
  getHistory: vi.fn(),
  subscribe: vi.fn(),
  subscribeClear: vi.fn(),
  getSnapshot: vi.fn(),
  subscribeSession: vi.fn(),
}));
vi.mock("@/lib/logging/activity-log", () => ({
  logEvent: deps.logEvent,
  clearHistory: deps.clearHistory,
  getHistory: deps.getHistory,
  subscribe: deps.subscribe,
  subscribeClear: deps.subscribeClear,
}));
vi.mock("@/lib/python/session", () => ({ getSnapshot: deps.getSnapshot, subscribe: deps.subscribeSession }));

const post = (body: unknown) =>
  new NextRequest("http://localhost:3000/api/logs/client", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

async function readAll(response: Response): Promise<string> {
  return await response.text();
}

beforeEach(() => {
  for (const mock of Object.values(deps)) mock.mockReset();
  deps.getHistory.mockReturnValue([]);
  deps.subscribe.mockReturnValue(() => {});
  deps.subscribeClear.mockReturnValue(() => {});
  deps.subscribeSession.mockReturnValue(() => {});
});

describe("/api/logs/client and /api/logs/clear", () => {
  it("writes a message from the browser to the log, marked as coming from the client", async () => {
    const { POST } = await import("./logs/client/route");
    expect((await POST(post({ message: "oops", level: "error" }))).status).toBe(200);
    expect(deps.logEvent).toHaveBeenCalledWith("[client] oops", "error");
  });

  it("accepts the success level and falls back to info for anything else", async () => {
    const { POST } = await import("./logs/client/route");
    await POST(post({ message: "a", level: "success" }));
    await POST(post({ message: "b", level: "weird" }));
    await POST(post({ message: "c" }));
    expect(deps.logEvent.mock.calls.map((c) => c[1])).toEqual(["success", "info", "info"]);
  });

  it("refuses a missing, empty or non-text message", async () => {
    const { POST } = await import("./logs/client/route");
    for (const body of [{}, { message: "" }, { message: 4 }, "nope"]) expect((await POST(post(body))).status).toBe(400);
    expect(deps.logEvent).not.toHaveBeenCalled();
  });

  it("clear: empties the history", async () => {
    const { POST } = await import("./logs/clear/route");
    expect(await (await POST()).json()).toEqual({ ok: true });
    expect(deps.clearHistory).toHaveBeenCalledTimes(1);
  });
});

describe("/api/logs/stream", () => {
  it("replays the history, then pushes new entries and clear events, and drops its listeners when closed", async () => {
    const entries = [{ message: "one" }, { message: "two" }];
    deps.getHistory.mockReturnValue(entries);
    let onEntry: (e: unknown) => void = () => {};
    let onClear: () => void = () => {};
    const unsubscribe = vi.fn();
    const unsubscribeClear = vi.fn();
    deps.subscribe.mockImplementation((fn) => {
      onEntry = fn;
      return unsubscribe;
    });
    deps.subscribeClear.mockImplementation((fn) => {
      onClear = fn;
      return unsubscribeClear;
    });
    const { GET } = await import("./logs/stream/route");
    const response = await GET();
    expect(response.headers.get("Content-Type")).toBe("text/event-stream");
    const reader = response.body?.getReader() as ReadableStreamDefaultReader<Uint8Array>;
    const decoder = new TextDecoder();
    const first = decoder.decode((await reader.read()).value);
    const second = decoder.decode((await reader.read()).value);
    expect(first).toBe(`data: ${JSON.stringify(entries[0])}\n\n`);
    expect(second).toBe(`data: ${JSON.stringify(entries[1])}\n\n`);
    onEntry({ message: "live" });
    expect(decoder.decode((await reader.read()).value)).toBe(`data: ${JSON.stringify({ message: "live" })}\n\n`);
    onClear();
    expect(decoder.decode((await reader.read()).value)).toBe("event: clear\ndata: {}\n\n");
    await reader.cancel();
    expect(unsubscribe).toHaveBeenCalled();
    expect(unsubscribeClear).toHaveBeenCalled();
  });
});

describe("/api/py-session/stream", () => {
  const request = (query = "?runId=r1") => new NextRequest(`http://localhost:3000/api/py-session/stream${query}`);
  const events = (text: string) =>
    text
      .split("\n\n")
      .filter(Boolean)
      .map((chunk) => JSON.parse(chunk.replace("data: ", "")));

  it("refuses a request without a run", async () => {
    const { GET } = await import("./py-session/stream/route");
    expect((await GET(request(""))).status).toBe(400);
  });

  it("an unknown run ends at once, with an exit and no code", async () => {
    deps.getSnapshot.mockReturnValue(undefined);
    const { GET } = await import("./py-session/stream/route");
    expect(events(await readAll(await GET(request())))).toEqual([{ type: "exit", exitCode: null }]);
  });

  it("a finished run replays its output and its exit, then closes", async () => {
    deps.getSnapshot.mockReturnValue({ stdout: "hi\n", stderr: "warn", exited: true, exitCode: 3, timedOut: true });
    const { GET } = await import("./py-session/stream/route");
    expect(events(await readAll(await GET(request())))).toEqual([
      { type: "stdout", data: "hi\n" },
      { type: "stderr", data: "warn" },
      { type: "exit", exitCode: 3, timedOut: true },
    ]);
    expect(deps.subscribeSession).not.toHaveBeenCalled();
  });

  it("a running run sends what it has, then live events until the exit, which closes the stream", async () => {
    deps.getSnapshot.mockReturnValue({ stdout: "", stderr: "", exited: false });
    let push: (e: unknown) => void = () => {};
    deps.subscribeSession.mockImplementation((_id, fn) => {
      push = fn;
      return () => {};
    });
    const { GET } = await import("./py-session/stream/route");
    const response = await GET(request());
    push({ type: "stdout", data: "a" });
    push({ type: "exit", exitCode: 0 });
    push({ type: "stdout", data: "after close is ignored" });
    expect(events(await readAll(response))).toEqual([
      { type: "stdout", data: "a" },
      { type: "exit", exitCode: 0 },
    ]);
  });

  it("the browser leaving drops the subscription", async () => {
    deps.getSnapshot.mockReturnValue({ stdout: "", stderr: "", exited: false });
    const unsubscribe = vi.fn();
    deps.subscribeSession.mockReturnValue(unsubscribe);
    const { GET } = await import("./py-session/stream/route");
    const response = await GET(request());
    await response.body?.cancel();
    expect(unsubscribe).toHaveBeenCalled();
  });
});
