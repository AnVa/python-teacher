// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TopicProgress } from "@/lib/excel";
import type { LessonBlock } from "@/lib/lesson-blocks";
import { useLessonPrefetch } from "./useLessonPrefetch";

const deps = vi.hoisted(() => ({ enabled: true, streamChat: vi.fn(), ordering: vi.fn(), clientLog: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/logging/client-log", () => ({ clientLog: deps.clientLog }));
vi.mock("@/lib/lesson/requests", () => ({
  get PREFETCH_ENABLED() {
    return deps.enabled;
  },
  WITHIN_TOPIC_BUFFER_SIZE: 2,
  PREFETCH_ABORTED_ERROR: "PrefetchAborted",
  exerciseOrderingSatisfied: deps.ordering,
  streamChat: deps.streamChat,
}));

const theory: LessonBlock = { kind: "theory", markdown: "t" };
const topic = { id: "PY-1", topic: "Loops" } as TopicProgress;
const settle = () => act(async () => {});

type Props = Partial<Parameters<typeof useLessonPrefetch>[0]>;
function mount(props: Props = {}) {
  const planRef = props.planRef ?? { current: [] as string[] };
  const planIndexRef = props.planIndexRef ?? { current: 0 };
  const initial = {
    userSlug: "ann",
    topicId: "PY-1",
    topic,
    blocks: [theory],
    blockIndex: 0,
    blockReady: true,
    ...props,
    planRef,
    planIndexRef,
  };
  return { ...renderHook((p: typeof initial) => useLessonPrefetch(p), { initialProps: initial }), planRef, planIndexRef, initial };
}

beforeEach(() => {
  deps.enabled = true;
  deps.streamChat.mockReset().mockImplementation(() => new Promise(() => {}));
  deps.ordering.mockReset().mockReturnValue(true);
  deps.clientLog.mockReset();
  deps.fetch.mockReset().mockResolvedValue({ json: async () => ({ ok: true, results: [] }) });
  vi.stubGlobal("fetch", deps.fetch);
});

describe("useLessonPrefetch: switched off", () => {
  it("does nothing", async () => {
    deps.enabled = false;
    mount();
    await settle();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(deps.streamChat).not.toHaveBeenCalled();
  });

  it("does nothing without a user or without blocks", async () => {
    mount({ userSlug: null });
    mount({ blocks: [] });
    await settle();
    expect(deps.fetch).not.toHaveBeenCalled();
    expect(deps.streamChat).not.toHaveBeenCalled();
  });
});

describe("useLessonPrefetch: warming up the next topics", () => {
  it("asks the server once when the lesson has blocks, and logs the outcome", async () => {
    deps.fetch.mockResolvedValue({
      json: async () => ({
        results: [
          { id: "PY-2", warmed: true },
          { id: "PY-3", warmed: false, reason: "already warm" },
        ],
      }),
    });
    const { rerender, initial } = mount();
    await settle();
    expect(deps.fetch).toHaveBeenCalledWith(
      "/api/prefetch-next",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ user: "ann", currentTopicId: "PY-1" }) })
    );
    expect(deps.clientLog).toHaveBeenCalledWith(expect.stringContaining("topic PY-2 completed"), "success");
    expect(deps.clientLog).toHaveBeenCalledWith(expect.stringContaining("topic PY-3 skipped (already warm)"), "info");
    rerender({ ...initial, blocks: [theory, theory] });
    await settle();
    expect(deps.fetch).toHaveBeenCalledTimes(1);
  });

  it("logs a skipped warm-up, and survives a failing request", async () => {
    deps.fetch.mockResolvedValueOnce({ json: async () => ({ skipped: true, reason: "chat is busy" }) });
    mount();
    await settle();
    expect(deps.clientLog).toHaveBeenCalledWith(expect.stringContaining("skipped (chat is busy)"));
    deps.fetch.mockRejectedValue(new Error("offline"));
    mount({ topicId: "PY-9" });
    await settle();
  });
});

describe("useLessonPrefetch: the next round of a topic", () => {
  it("asks for the next step once the plan is taught and the exercise allows it, and only once per set of blocks", async () => {
    const planRef = { current: ["a", "b"] };
    const planIndexRef = { current: 2 };
    const { result, rerender, initial } = mount({ planRef, planIndexRef });
    await settle();
    expect(deps.streamChat).toHaveBeenCalledTimes(1);
    expect(deps.streamChat.mock.calls[0].slice(0, 3)).toEqual(["ann", { kind: "continue", plan: ["a", "b"] }, "PY-1"]);
    expect(result.current.nextRoundRef.current?.forBlocks).toBe(initial.blocks);
    rerender({ ...initial });
    await settle();
    expect(deps.streamChat).toHaveBeenCalledTimes(1);
  });

  it("waits while the student has not got to the exercise yet", async () => {
    deps.ordering.mockReturnValue(false);
    mount();
    await settle();
    expect(deps.streamChat).not.toHaveBeenCalled();
  });

  it("does not ask for the next round while parts of the plan are still to be taught", async () => {
    const planRef = { current: ["a", "b", "c"] };
    mount({ planRef, planIndexRef: { current: 1 } });
    await settle();
    expect(deps.streamChat.mock.calls.every((call) => call[1].kind === "facet")).toBe(true);
  });
});

describe("useLessonPrefetch: the buffer of the next parts", () => {
  it("prepares the next two parts of the plan, one after another", async () => {
    const resolvers: Array<(text: string) => void> = [];
    deps.streamChat.mockImplementation(() => new Promise<string>((resolve) => resolvers.push(resolve)));
    const planRef = { current: ["a", "b", "c", "d"] };
    const { result } = mount({ planRef, planIndexRef: { current: 1 } });
    await settle();
    expect([...result.current.facetBufferRef.current.keys()]).toEqual([1, 2]);
    expect(deps.streamChat).toHaveBeenCalledTimes(1);
    expect(deps.streamChat.mock.calls[0][1]).toEqual({
      kind: "facet",
      facet: "b",
      topicName: "Loops",
      topicId: "PY-1",
      earlier: ["a"],
      later: ["c", "d"],
    });
    expect(deps.streamChat.mock.calls[0][4]).toBe("b");
    await act(async () => resolvers[0]("reply b"));
    await settle();
    expect(deps.streamChat).toHaveBeenCalledTimes(2);
    expect(deps.streamChat.mock.calls[1][1]).toMatchObject({ facet: "c" });
  });

  it("does not prepare past the end of the plan", async () => {
    const { result } = mount({ planRef: { current: ["a", "b"] }, planIndexRef: { current: 1 } });
    await settle();
    expect([...result.current.facetBufferRef.current.keys()]).toEqual([1]);
  });

  it("asks again for a part whose preparation was cut short by a chat turn", async () => {
    let calls = 0;
    deps.streamChat.mockImplementation(() => {
      calls++;
      if (calls === 1) {
        const err = new Error("interrupted");
        err.name = "PrefetchAborted";
        return Promise.reject(err);
      }
      return new Promise(() => {});
    });
    mount({ planRef: { current: ["a", "b"] }, planIndexRef: { current: 0 } });
    await settle();
    await settle();
    expect(deps.streamChat.mock.calls.filter((c) => c[1].facet === "a").length).toBeGreaterThanOrEqual(2);
  });

  it("drops what was prepared for another topic, and aborts what is still running", async () => {
    const planRef = { current: ["a", "b"] };
    const { result, rerender, initial } = mount({ planRef, planIndexRef: { current: 0 } });
    await settle();
    const running = [...result.current.facetBufferRef.current.values()].map((e) => e.controller);
    expect(running.length).toBeGreaterThan(0);
    planRef.current = [];
    rerender({ ...initial, topicId: "PY-2", planRef });
    await settle();
    expect(running.every((c) => c.signal.aborted)).toBe(true);
    expect(result.current.facetBufferRef.current.size).toBe(0);
  });

  it("aborts every background request when the page goes away", async () => {
    const { result, unmount } = mount({ planRef: { current: ["a", "b"] }, planIndexRef: { current: 0 } });
    await settle();
    const controllers = [...result.current.facetBufferRef.current.values()].map((e) => e.controller);
    unmount();
    expect(controllers.every((c) => c.signal.aborted)).toBe(true);
  });
});
