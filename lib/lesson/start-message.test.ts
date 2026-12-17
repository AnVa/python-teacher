import { describe, expect, it } from "vitest";
import type { TopicProgress } from "@/lib/excel";
import { buildStartMessage, resumePlanIndex } from "./start-message";

const topic = { topic: "Loops", subtopic: "for, while", attempts: 2, status: "in_progress" } as TopicProgress;

describe("resumePlanIndex", () => {
  it("is the first part that is not confirmed", () => {
    expect(resumePlanIndex(["a", "b", "c"], ["a", "c"])).toBe(1);
    expect(resumePlanIndex(["a", "b", "c"], [])).toBe(0);
  });

  it("is the length of the plan when everything is confirmed", () => {
    expect(resumePlanIndex(["a", "b"], ["A", "B"])).toBe(2);
  });

  it("is 0 for an empty plan", () => {
    expect(resumePlanIndex([], ["a"])).toBe(0);
  });
});

describe("buildStartMessage", () => {
  it("asks for the next part of the plan, with the parts taught before and after it", () => {
    expect(buildStartMessage({ plan: ["a", "b", "c"], planIndex: 1, topic, topicId: "PY-1" })).toEqual({
      kind: "facet",
      facet: "b",
      topicName: "Loops",
      topicId: "PY-1",
      earlier: ["a"],
      later: ["c"],
    });
  });

  it("uses the id as the name when the topic is unknown", () => {
    const request = buildStartMessage({ plan: ["a"], planIndex: 0, topic: null, topicId: "PY-1" });
    expect(request).toMatchObject({ kind: "facet", topicName: "PY-1" });
  });

  it("continues with consolidation when the whole plan was taught", () => {
    expect(buildStartMessage({ plan: ["a", "b"], planIndex: 2, topic, topicId: "PY-1" })).toEqual({ kind: "continue", plan: ["a", "b"] });
  });

  it("starts the topic when there is no plan yet", () => {
    expect(buildStartMessage({ plan: [], planIndex: 0, topic, topicId: "PY-1" })).toEqual({
      kind: "topic-start",
      topicId: "PY-1",
      topic: { name: "Loops", subtopic: "for, while", attempts: 2, status: "in_progress" },
    });
    expect(buildStartMessage({ plan: [], planIndex: 0, topic: null, topicId: "PY-1" })).toEqual({
      kind: "topic-start",
      topicId: "PY-1",
      topic: null,
    });
  });
});
