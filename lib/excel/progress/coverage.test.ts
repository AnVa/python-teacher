import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ readProgress: vi.fn(), updateProgress: vi.fn(), checkTopicCoverage: vi.fn() }));
vi.mock("./read", () => ({ readProgress: deps.readProgress }));
vi.mock("./update", () => ({ updateProgress: deps.updateProgress }));
vi.mock("../../lesson/topic-coverage", () => ({ checkTopicCoverage: deps.checkTopicCoverage }));

import { markFacetsCovered, syncCoveredAspects } from "./coverage";

const row = (covered: string[]) => ({ id: "T1", subtopic: "for, while", coveredAspects: covered });

beforeEach(() => {
  for (const mock of Object.values(deps)) mock.mockReset();
  deps.readProgress.mockResolvedValue([row(["for"])]);
});

describe("syncCoveredAspects", () => {
  it("adds what the text covered to what was covered before, never dropping any", async () => {
    deps.checkTopicCoverage.mockReturnValue({ covered: ["while"] });
    await syncCoveredAspects("ann", "T1");
    expect(deps.checkTopicCoverage).toHaveBeenCalledWith("ann", "T1", "for, while");
    expect(deps.updateProgress).toHaveBeenCalledWith("ann", [{ id: "T1", coveredAspects: ["for", "while"] }]);
  });

  it("does not write when nothing is new, or the topic is unknown", async () => {
    deps.checkTopicCoverage.mockReturnValue({ covered: ["FOR"] });
    await syncCoveredAspects("ann", "T1");
    await syncCoveredAspects("ann", "NOPE");
    expect(deps.updateProgress).not.toHaveBeenCalled();
  });
});

describe("markFacetsCovered", () => {
  it("marks exactly the given facets, keeping the earlier ones", async () => {
    await markFacetsCovered("ann", "T1", ["while", "break"]);
    expect(deps.updateProgress).toHaveBeenCalledWith("ann", [{ id: "T1", coveredAspects: ["for", "while", "break"] }]);
    expect(deps.checkTopicCoverage).not.toHaveBeenCalled();
  });

  it("does nothing for no facets, facets already marked, or an unknown topic", async () => {
    await markFacetsCovered("ann", "T1", []);
    await markFacetsCovered("ann", "T1", ["for"]);
    await markFacetsCovered("ann", "NOPE", ["x"]);
    expect(deps.updateProgress).not.toHaveBeenCalled();
  });
});
