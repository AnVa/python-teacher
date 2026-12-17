import { describe, expect, it } from "vitest";
import {
  EXPLANATION_MERGE_MAX_CHARS,
  isThinSection,
  mergeExplanationsBackward,
  mergeThinSections,
  splitTheoryIntoSections,
  THIN_MERGE_MAX_CHARS,
} from "./sections";

const prose = (n: number, word = "word") => Array.from({ length: n }, () => word).join(" ");

describe("isThinSection", () => {
  it("is true for a short body, ignoring headings", () => {
    expect(isThinSection("### Heading\nShort text.")).toBe(true);
  });

  it("is true for a long body that ends with a colon", () => {
    expect(isThinSection(`## Intro\n${prose(80)} as follows:`)).toBe(true);
  });

  it("is false for a long body or one with code", () => {
    expect(isThinSection(`## Intro\n${prose(80)}.`)).toBe(false);
    expect(isThinSection("## Intro\n```python\nx = 1\n```")).toBe(false);
  });
});

describe("splitTheoryIntoSections", () => {
  it("returns one section for text without headings", () => {
    expect(splitTheoryIntoSections("Just a paragraph.")).toEqual(["Just a paragraph."]);
  });

  it("splits on level 2 and 3 headings once there is real text", () => {
    const text = `## First\n${prose(60)}.\n\n### Second\n${prose(60)}.\n\n## Third\n${prose(60)}.`;
    const sections = splitTheoryIntoSections(text);
    expect(sections).toHaveLength(3);
    expect(sections[0].startsWith("## First")).toBe(true);
    expect(sections[1].startsWith("### Second")).toBe(true);
  });

  it("does not split on a # inside a code block", () => {
    const text = `## First\n${prose(60)}.\n\n\`\`\`python\n## not a heading\nx = 1\n\`\`\``;
    expect(splitTheoryIntoSections(text)).toHaveLength(1);
  });

  it("keeps a heading together with the heading directly under it", () => {
    const text = `## Section\n### Subsection\n${prose(60)}.`;
    expect(splitTheoryIntoSections(text)).toHaveLength(1);
  });
});

describe("mergeThinSections", () => {
  it("merges a thin lead-in forward into the next section", () => {
    const merged = mergeThinSections(["### How it works\nThe step sets the interval:", `### Example\n${prose(60)}.`]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toContain("The step sets the interval:");
  });

  it("keeps a trailing thin section on its own", () => {
    const merged = mergeThinSections([`## Big\n${prose(60)}.`, "## Check\nAnswer below:"]);
    expect(merged).toHaveLength(2);
  });

  it("does not build a section longer than the limit", () => {
    const thin = "## Lead\nShort:";
    const big = `## Big\n${prose(THIN_MERGE_MAX_CHARS)}.`;
    expect(mergeThinSections([thin, big])).toHaveLength(2);
  });
});

describe("mergeExplanationsBackward", () => {
  const withCode = "### Example\n```python\ncount = 0\nwhile count < 5:\n    count += 1\n```";

  it("merges a walkthrough of the example above into the example's section", () => {
    const merged = mergeExplanationsBackward([withCode, "### How does this example work?\nIt counts to five."]);
    expect(merged).toHaveLength(1);
  });

  it("does not merge a section that does not refer back", () => {
    expect(mergeExplanationsBackward([withCode, "### Another topic\nSomething new."])).toHaveLength(2);
  });

  it("does not merge a section that has its own code", () => {
    expect(mergeExplanationsBackward([withCode, "### How does this example work?\n```python\nx = 1\n```"])).toHaveLength(2);
  });

  it("does not build a screen past the size limit", () => {
    const long = `### How does this example work?\n${prose(EXPLANATION_MERGE_MAX_CHARS)}`;
    expect(mergeExplanationsBackward([withCode, long])).toHaveLength(2);
  });
});
