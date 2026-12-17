import { beforeEach, describe, expect, it } from "vitest";
import { checkTopicCoverage, clearTopicCoverage, recordTopicText } from "./topic-coverage";

beforeEach(() => {
  clearTopicCoverage("ann", "PY-1");
  clearTopicCoverage("bob", "PY-1");
});

describe("topic coverage", () => {
  it("is empty before anything was taught", () => {
    expect(checkTopicCoverage("ann", "PY-1", "int, float")).toEqual({ covered: [], missing: ["int", "float"] });
  });

  it("marks an aspect covered when every word of it appears in the lesson text", () => {
    recordTopicText("ann", "PY-1", "An int stores whole numbers. A float stores decimals.");
    expect(checkTopicCoverage("ann", "PY-1", "int, float, string slicing")).toEqual({
      covered: ["int", "float"],
      missing: ["string slicing"],
    });
  });

  it("needs all words of a multi-word aspect, not just one", () => {
    recordTopicText("ann", "PY-1", "We talk about slicing of lists.");
    expect(checkTopicCoverage("ann", "PY-1", "string slicing").covered).toEqual([]);
  });

  it("matches inflected words by their first five letters and ignores quotes and case", () => {
    recordTopicText("ann", "PY-1", 'The "Comprehension" syntax creates a list.');
    expect(checkTopicCoverage("ann", "PY-1", "list comprehensions").covered).toEqual(["list comprehensions"]);
  });

  it("keeps users and topics apart", () => {
    recordTopicText("ann", "PY-1", "floats everywhere");
    expect(checkTopicCoverage("bob", "PY-1", "float").covered).toEqual([]);
    expect(checkTopicCoverage("ann", "PY-2", "float").covered).toEqual([]);
  });

  it("accumulates text and forgets it when cleared", () => {
    recordTopicText("ann", "PY-1", "first int");
    recordTopicText("ann", "PY-1", "then float");
    expect(checkTopicCoverage("ann", "PY-1", "int, float").covered).toEqual(["int", "float"]);
    clearTopicCoverage("ann", "PY-1");
    expect(checkTopicCoverage("ann", "PY-1", "int").covered).toEqual([]);
  });

  it("ignores blank text and keeps only the last 60000 characters", () => {
    recordTopicText("ann", "PY-1", "   ");
    expect(checkTopicCoverage("ann", "PY-1", "int").covered).toEqual([]);
    recordTopicText("ann", "PY-1", `needle ${"x".repeat(70000)}`);
    expect(checkTopicCoverage("ann", "PY-1", "needle").covered).toEqual([]);
  });
});
