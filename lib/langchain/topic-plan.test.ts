import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TopicProgress } from "@/lib/excel";
import { getOrCreateFacetPlan, planTopicSteps } from "./topic-plan";

const deps = vi.hoisted(() => ({ invoke: vi.fn(), updateProgress: vi.fn(async () => []) }));
vi.mock("@/lib/ollama/config", () => ({ createHelperModel: () => ({ invoke: deps.invoke }) }));
vi.mock("@/lib/excel", () => ({ updateProgress: deps.updateProgress }));

const topic = { topic: "Loops", subtopic: "for, while, range()", level: "beginner" };
const answer = (content: unknown) =>
  deps.invoke.mockResolvedValue({ content: typeof content === "string" ? content : JSON.stringify(content) });

beforeEach(() => {
  deps.invoke.mockReset();
  deps.updateProgress.mockClear();
});

describe("planTopicSteps", () => {
  it("is empty for a topic without facets, without asking the model", async () => {
    expect(await planTopicSteps({ ...topic, subtopic: " , " })).toEqual([]);
    expect(deps.invoke).not.toHaveBeenCalled();
  });

  it("uses the model's plan when it covers the curriculum's facets", async () => {
    answer(["for", "while", "range()", "range() with a step"]);
    expect(await planTopicSteps(topic)).toEqual(["for", "while", "range()", "range() with a step"]);
  });

  it("finds the plan in text around it and trims and de-duplicates the steps", async () => {
    answer('Here is the plan:\n["for", " while ", "WHILE", "range()", ""]\nGood luck!');
    expect(await planTopicSteps(topic)).toEqual(["for", "while", "range()"]);
  });

  it.each([
    ["a plan that drops facets", ["for"]],
    ["a plan that is far too long", Array.from({ length: 20 }, (_, i) => `step ${i}`)],
    ["something that is not a list", { steps: ["a"] }],
    ["not JSON", "I will teach loops."],
  ])("falls back to the curriculum's facets for %s", async (_name, content) => {
    answer(content);
    expect(await planTopicSteps(topic)).toEqual(["for", "while", "range()"]);
  });

  it("falls back to the facets when the model fails", async () => {
    deps.invoke.mockRejectedValue(new Error("down"));
    expect(await planTopicSteps(topic)).toEqual(["for", "while", "range()"]);
  });
});

describe("getOrCreateFacetPlan", () => {
  const row = (facetPlan: string[]) => ({ ...topic, id: "PY-1", facetPlan }) as TopicProgress;

  it("returns the plan that is already stored, without asking the model", async () => {
    expect(await getOrCreateFacetPlan("ann", row(["a", "b"]))).toEqual(["a", "b"]);
    expect(deps.invoke).not.toHaveBeenCalled();
    expect(deps.updateProgress).not.toHaveBeenCalled();
  });

  it("makes a plan once and stores it in the progress file", async () => {
    answer(["for", "while", "range()"]);
    expect(await getOrCreateFacetPlan("ann", row([]))).toEqual(["for", "while", "range()"]);
    expect(deps.updateProgress).toHaveBeenCalledWith("ann", [{ id: "PY-1", facetPlan: ["for", "while", "range()"] }]);
  });

  it("stores nothing when there is no plan", async () => {
    await getOrCreateFacetPlan("ann", { ...row([]), subtopic: "" });
    expect(deps.updateProgress).not.toHaveBeenCalled();
  });
});
