import { describe, expect, it } from "vitest";
import { hasAspect, hasListEntry, mergeAspects, parseAspectList, topicAspects } from "./aspects";

describe("topicAspects", () => {
  it("prefers the facet plan", () => {
    expect(topicAspects("a, b", ["  one ", "", "two"])).toEqual(["one", "two"]);
  });

  it("falls back to the comma-separated subtopic", () => {
    expect(topicAspects("int, float,  str ,", [])).toEqual(["int", "float", "str"]);
  });
});

describe("hasListEntry", () => {
  it("matches whole entries only, so `int` is not found in `print formatting`", () => {
    expect(hasListEntry("print formatting, loops", "int")).toBe(false);
    expect(hasListEntry("print formatting, int", "int")).toBe(true);
  });

  it("matches an entry whose own text contains a comma", () => {
    expect(hasListEntry("a, b (x, y)", "b (x, y)")).toBe(true);
  });

  it("escapes regular-expression characters", () => {
    expect(hasListEntry("f(x), g[y]", "f(x)")).toBe(true);
    expect(hasListEntry("abc", "a.c")).toBe(false);
  });
});

describe("hasAspect", () => {
  it("ignores case and surrounding spaces", () => {
    expect(hasAspect(["Loops", "range()"], "  loops ")).toBe(true);
    expect(hasAspect(["Loops"], "while")).toBe(false);
  });
});

describe("parseAspectList and mergeAspects", () => {
  it("parses a comma list", () => {
    expect(parseAspectList("a, b,,c ")).toEqual(["a", "b", "c"]);
    expect(parseAspectList("")).toEqual([]);
  });

  it("adds only new, non-blank aspects, keeping the order", () => {
    expect(mergeAspects(["a", "b"], ["B", " c ", "", "d"])).toEqual(["a", "b", "c", "d"]);
  });

  it("does not change the list it was given", () => {
    const current = ["a"];
    mergeAspects(current, ["b"]);
    expect(current).toEqual(["a"]);
  });
});
