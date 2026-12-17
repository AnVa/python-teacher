import { afterEach, describe, expect, it, vi } from "vitest";
import { PREFETCH_ABORTED_MARKER, TRUNCATED_REPLY_MARKER } from "@/lib/chat/markers";
import type { LessonBlock } from "@/lib/lesson-blocks";
import { exerciseOrderingSatisfied, PREFETCH_ABORTED_ERROR, streamChat, verifyMarkdownCode, verifyQuizzes } from "./requests";

afterEach(() => {
  vi.unstubAllGlobals();
});

const theory: LessonBlock = { kind: "theory", markdown: "t" };
const quiz: LessonBlock = { kind: "quiz", questions: [] };
const exercise: LessonBlock = { kind: "exercise", spec: { instructions: "i" } };

describe("exerciseOrderingSatisfied", () => {
  it("is true when the lesson has no exercise", () => {
    expect(exerciseOrderingSatisfied([theory, quiz], 0, false)).toBe(true);
  });

  it("is false before the exercise, and on it until it is ready, true once it is ready or passed", () => {
    const blocks = [theory, quiz, exercise];
    expect(exerciseOrderingSatisfied(blocks, 1, true)).toBe(false);
    expect(exerciseOrderingSatisfied(blocks, 2, false)).toBe(false);
    expect(exerciseOrderingSatisfied(blocks, 2, true)).toBe(true);
    expect(exerciseOrderingSatisfied([...blocks, theory], 3, false)).toBe(true);
  });
});

function stubStream(text: string) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(text, { status: 200 }))
  );
}

describe("streamChat", () => {
  it("returns the reply of the tutor", async () => {
    stubStream("the reply");
    expect(await streamChat("ann", { kind: "continue", plan: [] }, "PY-1")).toBe("the reply");
  });

  it("sends a lesson step as a real request and a background one as a prefetch", async () => {
    stubStream("x");
    await streamChat("ann", { kind: "continue", plan: [] }, "PY-1");
    await streamChat("ann", { kind: "continue", plan: [] }, "PY-1", new AbortController().signal, "loops");
    const calls = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls;
    const first = JSON.parse(calls[0][1].body);
    const second = JSON.parse(calls[1][1].body);
    expect(first.context).toMatchObject({ isLessonStep: true, isPrefetch: false, topicId: "PY-1" });
    expect(second.context).toMatchObject({ isLessonStep: false, isPrefetch: true, facet: "loops" });
  });

  it("raises a recognisable error when a background request was interrupted by a chat turn", async () => {
    stubStream(`partial${PREFETCH_ABORTED_MARKER}`);
    await expect(streamChat("ann", { kind: "continue", plan: [] }, "PY-1", new AbortController().signal)).rejects.toMatchObject({
      name: PREFETCH_ABORTED_ERROR,
    });
  });

  it("raises an error when the reply was cut off", async () => {
    stubStream(`partial${TRUNCATED_REPLY_MARKER}`);
    await expect(streamChat("ann", { kind: "continue", plan: [] }, "PY-1")).rejects.toThrow("cut off");
  });
});

describe("verifyQuizzes and verifyMarkdownCode", () => {
  it("return what the server verified", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ blocks: [quiz], changed: true, markdown: "fixed" }))
    );
    expect(await verifyQuizzes([theory], "PY-1", "ann")).toMatchObject({ blocks: [quiz], changed: true });
    expect(await verifyMarkdownCode("raw")).toBe("fixed");
  });

  it("fall back to the input when the server fails or answers nonsense", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("x", { status: 500 }))
    );
    expect(await verifyQuizzes([theory], "PY-1", "ann")).toEqual({ blocks: [theory], changed: false });
    expect(await verifyMarkdownCode("raw")).toBe("raw");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ blocks: "no", markdown: 5 }))
    );
    expect(await verifyQuizzes([theory], "PY-1", "ann")).toEqual({ blocks: [theory], changed: false });
    expect(await verifyMarkdownCode("raw")).toBe("raw");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("offline");
      })
    );
    expect(await verifyQuizzes([theory], "PY-1", "ann")).toEqual({ blocks: [theory], changed: false });
    expect(await verifyMarkdownCode("raw")).toBe("raw");
  });
});
