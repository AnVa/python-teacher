import { beforeEach, describe, expect, it, vi } from "vitest";
import { streamStructuredReview } from "./review-stream";

const deps = vi.hoisted(() => ({ stream: vi.fn(), logEvent: vi.fn(), options: [] as unknown[] }));
vi.mock("@/lib/logging/activity-log", () => ({ logEvent: deps.logEvent }));
vi.mock("@/lib/ollama/config", () => ({
  createHelperModel: (label: string, options: unknown) => {
    deps.options.push([label, options]);
    return { stream: deps.stream };
  },
}));

const messages = [
  { role: "system" as const, content: "s" },
  { role: "user" as const, content: "u" },
];
const chunks = (...parts: string[]) => ({
  async *[Symbol.asyncIterator]() {
    for (const content of parts) yield { content };
  },
});
const review = { verdict: "Good job.", problems: [], tips: [] };

beforeEach(() => {
  deps.stream.mockReset();
  deps.logEvent.mockReset();
  deps.options.length = 0;
});

describe("streamStructuredReview", () => {
  it("shows the review piece by piece as it is written and returns all of it", async () => {
    const json = JSON.stringify(review);
    deps.stream.mockResolvedValue(chunks(json.slice(0, 20), json.slice(20)));
    const emit = vi.fn();
    const result = await streamStructuredReview(messages, emit);
    expect(result).toBe("Good job.");
    expect(emit.mock.calls.map((c) => c[0]).join("")).toBe("Good job.");
    expect(deps.options[0]).toEqual(["review", expect.objectContaining({ maxTokens: 1500, format: expect.anything() })]);
  });

  it("gives the review for a reply that is JSON all at once", async () => {
    deps.stream.mockResolvedValue(chunks(JSON.stringify(review)));
    expect(await streamStructuredReview(messages, vi.fn())).toBe("Good job.");
  });

  it("returns null, so that the caller writes a text review, when the JSON cannot be read", async () => {
    deps.stream.mockResolvedValue(chunks("not json at all"));
    expect(await streamStructuredReview(messages, vi.fn())).toBeNull();
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("could not be read"), "error");
  });

  it("throws when the model fails before anything was shown", async () => {
    deps.stream.mockRejectedValue(new Error("down"));
    await expect(streamStructuredReview(messages, vi.fn())).rejects.toThrow("down");
  });

  it("keeps what was shown when the model breaks off midway, and says so", async () => {
    const json = JSON.stringify({ verdict: "Fine so far.", problems: [{ issue: "One.", fixed_code: "x" }], tips: [] });
    deps.stream.mockResolvedValue({
      async *[Symbol.asyncIterator]() {
        yield { content: json.slice(0, 40) };
        throw new Error("connection lost");
      },
    });
    const emit = vi.fn();
    const result = await streamStructuredReview(messages, emit);
    expect(result).toContain("Fine so far.");
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("broke off (connection lost)"), "error");
  });

  it("stops a generation that drifts into white space and keeps what is complete", async () => {
    let afterStop = false;
    deps.stream.mockResolvedValue({
      async *[Symbol.asyncIterator]() {
        yield { content: '{"verdict": "Done."' };
        yield { content: `, "problems": []${" ".repeat(70)}` };
        afterStop = true;
        yield { content: "never read" };
      },
    });
    const result = await streamStructuredReview(messages, vi.fn());
    expect(result).toBe("Done.");
    expect(afterStop).toBe(false);
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("drifted into white space"), "error");
  });

  it("stops a reply far longer than any review", async () => {
    deps.stream.mockResolvedValue(chunks('{"verdict": "Short."', `, "x": "${"a".repeat(9000)}`));
    expect(await streamStructuredReview(messages, vi.fn())).toBe("Short.");
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("ran on"), "error");
  });

  it("passes the caller's abort on to the model", async () => {
    deps.stream.mockResolvedValue(chunks(JSON.stringify(review)));
    const controller = new AbortController();
    await streamStructuredReview(messages, vi.fn(), controller.signal);
    const options = deps.stream.mock.calls[0][1] as { signal: AbortSignal };
    controller.abort();
    expect(options.signal.aborted).toBe(true);
  });

  it("ignores pieces that are not text", async () => {
    deps.stream.mockResolvedValue({
      async *[Symbol.asyncIterator]() {
        yield { content: [{ type: "text" }] };
        yield { content: JSON.stringify(review) };
      },
    });
    expect(await streamStructuredReview(messages, vi.fn())).toBe("Good job.");
  });
});
