import { afterEach, describe, expect, it, vi } from "vitest";
import { streamChatRequest } from "./stream-chat";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function streamOf(chunks: string[], delayMs = 0): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const chunk of chunks) {
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream);
}

describe("streamChatRequest", () => {
  it("returns the whole reply and reports the text so far after each piece", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => streamOf(["Hel", "lo ", "world"]))
    );
    const seen: string[] = [];
    const text = await streamChatRequest({ a: 1 }, { onChunk: (t) => seen.push(t) });
    expect(text).toBe("Hello world");
    expect(seen).toEqual(["Hel", "Hello ", "Hello world"]);
  });

  it("posts the body as JSON to the chat endpoint", async () => {
    const fetchMock = vi.fn(async () => streamOf(["x"]));
    vi.stubGlobal("fetch", fetchMock);
    await streamChatRequest({ user: "ann" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/chat");
    expect(init.method).toBe("POST");
    expect(init.body).toBe('{"user":"ann"}');
  });

  it("does not take a refusal of the server for an answer of the tutor", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json({ error: "Invalid request" }, { status: 400 })));
    await expect(streamChatRequest({})).rejects.toThrow("Invalid request");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("oops", { status: 502 })));
    await expect(streamChatRequest({})).rejects.toThrow("The server answered 502");
  });

  it("returns an empty reply when there is no body", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null))
    );
    expect(await streamChatRequest({})).toBe("");
  });

  it("decodes a character split between two pieces", async () => {
    const bytes = new TextEncoder().encode("Привет");
    const response = new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(bytes.slice(0, 3));
          controller.enqueue(bytes.slice(3));
          controller.close();
        },
      })
    );
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response)
    );
    expect(await streamChatRequest({})).toBe("Привет");
  });

  it("gives up with a clear message when the tutor stops answering", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))))
      )
    );
    await expect(streamChatRequest({}, { inactivityTimeoutMs: 20 })).rejects.toThrow("did not respond in time");
  });

  it("stops when the caller aborts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))))
      )
    );
    const controller = new AbortController();
    const pending = streamChatRequest({}, { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toThrow();
  });
});
