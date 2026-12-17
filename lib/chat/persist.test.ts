import { beforeEach, describe, expect, it, vi } from "vitest";
import { getLessonState, lessonStateKey, saveLessonState } from "@/lib/lesson/state";
import { checkTopicCoverage, clearTopicCoverage } from "@/lib/lesson/topic-coverage";
import { saveReplyToLessonState, trackCoverage } from "./persist";
import type { ChatRequest } from "./request";

vi.mock("@/lib/logging/activity-log", () => ({ logEvent: vi.fn() }));
const excel = vi.hoisted(() => ({
  appendSessionLog: vi.fn(async () => {}),
  markFacetsCovered: vi.fn(async () => {}),
  syncCoveredAspects: vi.fn(async () => {}),
}));
vi.mock("@/lib/excel", () => excel);

const request = (over: Partial<ChatRequest> = {}): ChatRequest => ({
  user: "ann",
  topicId: "PY-1",
  facet: "loops",
  isLessonStep: true,
  isPrefetch: false,
  isFreeChat: false,
  isFacetExplanation: true,
  isExerciseReview: false,
  isLessonContinue: false,
  onlyTools: [],
  disableThinking: false,
  threadId: "t",
  logTag: "x",
  ...over,
});

beforeEach(() => {
  for (const mock of Object.values(excel)) mock.mockReset().mockResolvedValue(undefined);
  clearTopicCoverage("ann", "PY-1");
});

describe("trackCoverage", () => {
  it("does nothing without a topic", () => {
    trackCoverage(request({ topicId: undefined }), "text");
    expect(excel.markFacetsCovered).not.toHaveBeenCalled();
  });

  it("marks the named facet covered and writes a line in the session log for an explanation", () => {
    trackCoverage(request(), "A loop repeats.");
    expect(excel.markFacetsCovered).toHaveBeenCalledWith("ann", "PY-1", ["loops"]);
    expect(excel.appendSessionLog).toHaveBeenCalledWith("ann", expect.objectContaining({ type: "theory", summary: "Explained: loops" }));
  });

  it("records the text for the heuristic but marks nothing for a background request, which has not been shown to anyone", () => {
    trackCoverage(request({ isPrefetch: true }), "slicing of lists");
    expect(excel.markFacetsCovered).not.toHaveBeenCalled();
    expect(checkTopicCoverage("ann", "PY-1", "slicing").covered).toEqual(["slicing"]);
  });

  it("falls back to the text heuristic when no facet is named", () => {
    trackCoverage(request({ facet: undefined, isFacetExplanation: false }), "text");
    expect(excel.syncCoveredAspects).toHaveBeenCalledWith("ann", "PY-1");
    expect(excel.appendSessionLog).not.toHaveBeenCalled();
  });

  it("survives a failing progress file", async () => {
    excel.markFacetsCovered.mockRejectedValue(new Error("disk"));
    excel.appendSessionLog.mockRejectedValue(new Error("disk"));
    expect(() => trackCoverage(request(), "text")).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

describe("saveReplyToLessonState", () => {
  const theory =
    "A for loop repeats the actions for every item of a collection. The loop variable holds the current item on each pass, and the " +
    "indented block under the loop line runs once per item until the collection is exhausted, which is why no counting is needed.";

  it("saves the parsed blocks of a lesson step at the start", () => {
    saveReplyToLessonState(
      request({ user: "sv1" }),
      `${theory}\n\n\`\`\`quiz\n{"question": "q", "options": ["a", "b"], "correctIndex": 0}\n\`\`\``
    );
    const state = getLessonState(lessonStateKey("sv1", "PY-1"));
    expect(state?.blockIndex).toBe(0);
    expect(state?.blocks.map((b) => b.kind)).toContain("quiz");
  });

  it("moves the saved position of the plan after the facet that was explained", () => {
    const key = lessonStateKey("sv2", "PY-1");
    saveLessonState(key, [], 0, { plan: ["a", "loops", "c"], planIndex: 0 });
    saveReplyToLessonState(request({ user: "sv2" }), theory);
    expect(getLessonState(key)).toMatchObject({ plan: ["a", "loops", "c"], planIndex: 2 });
  });

  it("saves nothing for an empty reply, a chat message or a request without a topic", () => {
    saveReplyToLessonState(request({ user: "sv3" }), "  ");
    saveReplyToLessonState(request({ user: "sv3", isLessonStep: false }), theory);
    saveReplyToLessonState(request({ user: "sv3", topicId: undefined }), theory);
    expect(getLessonState(lessonStateKey("sv3", "PY-1"))).toBeNull();
  });
});
