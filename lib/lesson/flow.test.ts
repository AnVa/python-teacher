import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  blocksFromReply,
  facetRequest,
  fetchPlanAndSavedLesson,
  nextTopicIfCompleted,
  replyErrorMessage,
  saveLessonOnServer,
} from "./flow";

const json = (body: unknown) => new Response(JSON.stringify(body));
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("blocksFromReply", () => {
  it("returns the steps of a reply", () => {
    const result = blocksFromReply("Some theory about loops.");
    expect(result.parsed).toBe(true);
    expect(result.blocks[0]).toMatchObject({ kind: "theory" });
  });

  it("shows a reply with no steps as it is, and an empty one as a note that the tutor has not replied", () => {
    expect(blocksFromReply("").parsed).toBe(false);
    expect(blocksFromReply("")).toMatchObject({ blocks: [{ kind: "theory", markdown: expect.stringContaining("hasn't replied") }] });
  });
});

describe("replyErrorMessage", () => {
  it("says the reply was incomplete for one the server discarded, and blames the connection otherwise", () => {
    expect(replyErrorMessage("reply looked cut off")).toContain("incomplete");
    expect(replyErrorMessage("the model returned an EMPTY reply")).toContain("incomplete");
    expect(replyErrorMessage("fetch failed")).toContain("Check that Ollama is running");
  });
});

describe("saveLessonOnServer", () => {
  it("posts the batch with the plan position when there is a plan, and without it when there is none", () => {
    fetchMock.mockResolvedValue(json({}));
    saveLessonOnServer("ann", "T1", [], 2, ["a", "b"], 1);
    saveLessonOnServer("ann", "T1", [], 0, [], 0);
    const bodies = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(bodies[0]).toMatchObject({ user: "ann", topic: "T1", blockIndex: 2, plan: ["a", "b"], planIndex: 1 });
    expect(bodies[1]).not.toHaveProperty("plan");
  });

  it("does not mind a failed request", () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    expect(() => saveLessonOnServer("ann", "T1", [], 0, [], 0)).not.toThrow();
  });
});

describe("fetchPlanAndSavedLesson", () => {
  it("returns the plan and the saved batch, asking with the names encoded", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.startsWith("/api/topic-plan")
        ? json({ plan: ["a"] })
        : json({ state: { blocks: [{ kind: "theory", markdown: "x" }], blockIndex: 1 } })
    );
    const result = await fetchPlanAndSavedLesson("a b", "T 1");
    expect(result.plan).toEqual(["a"]);
    expect(result.saved?.blockIndex).toBe(1);
    expect(fetchMock.mock.calls[0][0]).toContain("user=a%20b&topic=T%201");
  });

  it("returns an empty plan and nothing saved when the requests fail or hold nothing", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    expect(await fetchPlanAndSavedLesson("ann", "T1")).toEqual({ plan: [], saved: null });
    fetchMock
      .mockReset()
      .mockImplementation(async (url: string) =>
        url.startsWith("/api/topic-plan") ? json({ plan: "bad" }) : json({ state: { blocks: [] } })
      );
    expect(await fetchPlanAndSavedLesson("ann", "T1")).toEqual({ plan: [], saved: null });
  });
});

describe("nextTopicIfCompleted", () => {
  const progress = (status: string) => json({ progress: [{ id: "T1", status }] });

  it("is null when the topic is not completed, without asking for the next one", async () => {
    fetchMock.mockResolvedValue(progress("in_progress"));
    expect(await nextTopicIfCompleted("ann", "T1")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("is the next topic when this one is completed", async () => {
    fetchMock.mockResolvedValueOnce(progress("completed")).mockResolvedValueOnce(json({ nextTopicId: "T2" }));
    expect(await nextTopicIfCompleted("ann", "T1")).toBe("T2");
    expect(fetchMock.mock.calls[1][0]).toContain("next=1");
  });

  it("is null when there is no next topic, or it is the same one", async () => {
    fetchMock.mockResolvedValueOnce(progress("completed")).mockResolvedValueOnce(json({ nextTopicId: null }));
    expect(await nextTopicIfCompleted("ann", "T1")).toBeNull();
    fetchMock.mockResolvedValueOnce(progress("completed")).mockResolvedValueOnce(json({ nextTopicId: "T1" }));
    expect(await nextTopicIfCompleted("ann", "T1")).toBeNull();
  });
});

describe("facetRequest", () => {
  it("names the facet, the ones taught before it and the ones that come later", () => {
    expect(facetRequest("Loops", "T1", ["a", "b", "c"], 1)).toEqual({
      kind: "facet",
      facet: "b",
      topicName: "Loops",
      topicId: "T1",
      earlier: ["a"],
      later: ["c"],
    });
  });
});
