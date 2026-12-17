import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SolutionVerdict } from "@/lib/langchain/review-verdict";
import type { ChatRequest } from "./request";
import { recordReviewOutcome } from "./review-outcome";

const excel = vi.hoisted(() => ({
  appendSessionLog: vi.fn(async () => {}),
  hasAspect: (list: string[], aspect: string) => list.some((a) => a.toLowerCase() === aspect.toLowerCase()),
  readProgress: vi.fn(async () => [] as unknown[]),
  topicAspects: (subtopic: string, plan: string[]) => (plan.length > 0 ? plan : subtopic.split(",").map((s) => s.trim())),
  updateProgress: vi.fn(async () => []),
}));
vi.mock("@/lib/excel", () => excel);
vi.mock("@/lib/logging/activity-log", () => ({ logEvent: vi.fn() }));

const request = (over: Partial<ChatRequest> = {}): ChatRequest => ({
  user: "ann",
  topicId: "PY-1",
  facet: "loops",
  isLessonStep: false,
  isPrefetch: false,
  isFreeChat: false,
  isFacetExplanation: false,
  isExerciseReview: true,
  isLessonContinue: false,
  onlyTools: [],
  disableThinking: true,
  threadId: "t",
  logTag: "facet: loops",
  ...over,
});
const good: SolutionVerdict = { passed: true, score: 10, unmet: [] };
const bad: SolutionVerdict = { passed: false, score: 5, unmet: ["a", "b"] };

beforeEach(() => {
  excel.updateProgress.mockReset().mockResolvedValue([]);
  excel.appendSessionLog.mockReset().mockResolvedValue(undefined);
  excel.readProgress.mockReset().mockResolvedValue([]);
});

describe("recordReviewOutcome", () => {
  it("records nothing for a request that is not a review of a topic", async () => {
    expect(await recordReviewOutcome(request({ isExerciseReview: false }), good)).toBeNull();
    expect(await recordReviewOutcome(request({ isFreeChat: true }), good)).toBeNull();
    expect(await recordReviewOutcome(request({ topicId: undefined }), good)).toBeNull();
    expect(excel.updateProgress).not.toHaveBeenCalled();
  });

  it("does not count a solution that could not be judged", async () => {
    expect(await recordReviewOutcome(request(), null)).toBeNull();
    expect(excel.updateProgress).not.toHaveBeenCalled();
    expect(excel.appendSessionLog).not.toHaveBeenCalled();
  });

  it("confirms the part and stores its score for an accepted solution", async () => {
    expect(await recordReviewOutcome(request(), good)).toBe(true);
    expect(excel.updateProgress).toHaveBeenCalledWith("ann", [
      { id: "PY-1", attemptsIncrement: 1, confirmedAspectsAdd: ["loops"], partScores: [{ part: "loops", kind: "exercise", score: 10 }] },
    ]);
    expect(excel.appendSessionLog).toHaveBeenCalledWith(
      "ann",
      expect.objectContaining({ type: "exercise", summary: "loops: accepted (10/10)", mistakes: "" })
    );
  });

  it("keeps the part open, stores the score and a note for a solution that is not accepted", async () => {
    expect(await recordReviewOutcome(request(), bad)).toBe(false);
    const [, updates] = excel.updateProgress.mock.calls[0] as unknown as [string, Record<string, unknown>[]];
    expect(updates[0]).toMatchObject({
      id: "PY-1",
      attemptsIncrement: 1,
      partScores: [{ part: "loops", kind: "exercise", score: 5 }],
      difficultiesAdd: "Exercise [loops] 5/10, not accepted — unmet: a, b",
    });
    expect(updates[0]).not.toHaveProperty("confirmedAspectsAdd");
    expect(excel.appendSessionLog).toHaveBeenCalledWith(
      "ann",
      expect.objectContaining({ summary: "loops: not accepted (5/10)", mistakes: "The solution did not meet the task" })
    );
  });

  it("confirms every part not yet confirmed for an exercise after the plan", async () => {
    excel.readProgress.mockResolvedValue([{ id: "PY-1", subtopic: "a, b, c", facetPlan: ["a", "b", "c"], confirmedAspects: ["b"] }]);
    await recordReviewOutcome(request({ facet: undefined }), good);
    const [, updates] = excel.updateProgress.mock.calls[0] as unknown as [string, Record<string, unknown>[]];
    expect(updates[0].confirmedAspectsAdd).toEqual(["a", "c"]);
    expect(updates[0].partScores).toEqual([
      { part: "a", kind: "exercise", score: 10 },
      { part: "c", kind: "exercise", score: 10 },
    ]);
  });

  it("stores no part score for a rejected exercise after the plan", async () => {
    await recordReviewOutcome(request({ facet: undefined }), bad);
    const [, updates] = excel.updateProgress.mock.calls[0] as unknown as [string, Record<string, unknown>[]];
    expect(updates[0]).not.toHaveProperty("partScores");
    expect(updates[0].difficultiesAdd).toContain("[after the plan]");
  });

  it("still answers when the progress file cannot be written", async () => {
    excel.updateProgress.mockRejectedValue(new Error("disk full"));
    expect(await recordReviewOutcome(request(), good)).toBe(true);
  });
});
