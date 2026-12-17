import { describe, expect, it } from "vitest";
import type { TopicProgress } from "./schema";
import { getCurrentCategory, pickTopicCandidates } from "./topic-selection";

const row = (over: Partial<TopicProgress> & { id: string }): TopicProgress =>
  ({
    category: "Basics",
    topic: over.id,
    subtopic: "",
    level: "beginner",
    prerequisites: [],
    officialDocsUrl: "",
    status: "not_started",
    score: 0,
    attempts: 0,
    lastReviewedAt: "",
    difficulties: "",
    recommendedRevisitId: "",
    priority: 1,
    coveredAspects: [],
    confirmedAspects: [],
    facetPlan: [],
    partScores: {},
    ...over,
  }) as TopicProgress;

describe("pickTopicCandidates", () => {
  it("puts topics in progress or to review before new ones, each by priority", () => {
    const rows = [
      row({ id: "new-1", priority: 1 }),
      row({ id: "review", status: "needs_review", priority: 5 }),
      row({ id: "going", status: "in_progress", priority: 3 }),
      row({ id: "new-2", priority: 2 }),
    ];
    expect(pickTopicCandidates(rows).map((r) => r.id)).toEqual(["going", "review", "new-1", "new-2"]);
  });

  it("never offers a completed topic", () => {
    expect(pickTopicCandidates([row({ id: "done", status: "completed" }), row({ id: "next", priority: 2 })]).map((r) => r.id)).toEqual([
      "next",
    ]);
  });

  it("offers a new topic only when its prerequisites are completed", () => {
    const rows = [
      row({ id: "a", status: "completed", priority: 1 }),
      row({ id: "b", prerequisites: ["a"], priority: 2 }),
      row({ id: "c", prerequisites: ["b"], priority: 3 }),
    ];
    expect(pickTopicCandidates(rows).map((r) => r.id)).toEqual(["b"]);
  });

  it("is empty when everything is done or locked", () => {
    expect(pickTopicCandidates([row({ id: "a", status: "completed" })])).toEqual([]);
    expect(pickTopicCandidates([row({ id: "b", prerequisites: ["missing"] })])).toEqual([]);
  });

  it("stays in the category of the most recently completed topic when it has candidates", () => {
    const rows = [
      row({ id: "done", category: "Data", status: "completed", lastReviewedAt: "2026-01-02T00:00:00Z" }),
      row({ id: "basics-next", category: "Basics", priority: 1 }),
      row({ id: "data-next", category: "Data", priority: 9 }),
    ];
    expect(pickTopicCandidates(rows).map((r) => r.id)).toEqual(["data-next", "basics-next"]);
  });

  it("restricts to a category when asked", () => {
    const rows = [row({ id: "a", category: "A" }), row({ id: "b", category: "B" })];
    expect(pickTopicCandidates(rows, { category: "B" }).map((r) => r.id)).toEqual(["b"]);
  });
});

describe("getCurrentCategory", () => {
  it("is the category of the most recently reviewed completed topic", () => {
    const rows = [
      row({ id: "a", category: "A", status: "completed", lastReviewedAt: "2026-01-01" }),
      row({ id: "b", category: "B", status: "completed", lastReviewedAt: "2026-02-01" }),
    ];
    expect(getCurrentCategory(rows, [])).toBe("B");
  });

  it("falls back to the topics in progress, and to nothing", () => {
    const going = row({ id: "g", category: "G", status: "in_progress", lastReviewedAt: "2026-03-01" });
    expect(getCurrentCategory([going], [going])).toBe("G");
    expect(getCurrentCategory([row({ id: "x" })], [])).toBeNull();
  });
});
