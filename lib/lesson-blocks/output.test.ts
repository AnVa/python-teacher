import { describe, expect, it } from "vitest";
import { fixHashOutputLines, isLikelyProseLine, normalizeOutputSections, OUTPUT_LABEL_LINE_RE, splitGluedClosingFences } from "./output";

describe("OUTPUT_LABEL_LINE_RE", () => {
  it.each(["Output:", "**Output:**", "# Output:", "### Result", "Вывод:", "**Результат**", "Salida:", "resultado"])(
    "matches %s",
    (line) => {
      expect(OUTPUT_LABEL_LINE_RE.test(line)).toBe(true);
    }
  );

  it.each(["The output is five", "Output: 5", "# Outputs:"])("does not match %s", (line) => {
    expect(OUTPUT_LABEL_LINE_RE.test(line)).toBe(false);
  });
});

describe("isLikelyProseLine", () => {
  it("treats list items, quotes, headings and bold lead-ins as prose", () => {
    for (const line of ["- an item", "> a quote", "## Heading", "**Note** this", "1. step", "2) step"])
      expect(isLikelyProseLine(line)).toBe(true);
  });

  it("treats a short Russian program output as output, a Russian sentence as prose", () => {
    expect(isLikelyProseLine("Привет, мир!")).toBe(false);
    expect(isLikelyProseLine("Это объяснение того, что произошло.")).toBe(true);
  });

  it("treats ordinary output lines as output", () => {
    expect(isLikelyProseLine("i = 0")).toBe(false);
    expect(isLikelyProseLine("[1, 2, 3]")).toBe(false);
  });
});

describe("splitGluedClosingFences", () => {
  it("splits text glued to a closing fence", () => {
    expect(splitGluedClosingFences("```python\nx = 1\n```Now let's check")).toBe("```python\nx = 1\n```\n\nNow let's check");
  });

  it("leaves a normal block alone", () => {
    const text = "```python\nx = 1\n```\ntext";
    expect(splitGluedClosingFences(text)).toBe(text);
  });
});

describe("fixHashOutputLines", () => {
  it("turns bare `# Output:` lines outside a fence into a labelled text block", () => {
    const fixed = fixHashOutputLines("Intro\n# Output: i = 0\n# i = 1\n# i = 2\n\nAfter");
    expect(fixed).toBe("Intro\n**Output:**\n\n```text\ni = 0\ni = 1\ni = 2\n```\n\nAfter");
  });

  it("does not touch comments inside code fences", () => {
    const text = "```python\n# Output: 5\nprint(5)\n```";
    expect(fixHashOutputLines(text)).toBe(text);
  });

  it("leaves a bare label with no lines to the next step", () => {
    expect(fixHashOutputLines("# Output:\nplain line")).toBe("# Output:\nplain line");
  });
});

describe("normalizeOutputSections", () => {
  it("rewrites the label into the profile's language and fences loose output lines", () => {
    const fixed = normalizeOutputSections("Output:\ni = 0\ni = 1\n\nText", "Вывод:");
    expect(fixed).toBe("**Вывод:**\n\n```text\ni = 0\ni = 1\n```\n\nText");
  });

  it("shows output written as a python block as plain text", () => {
    const fixed = normalizeOutputSections("Output:\n```python\n5\n```", "Output:");
    expect(fixed).toContain("```text\n5\n```");
    expect(fixed).not.toContain("```python");
  });

  it("stops at prose under the output", () => {
    const fixed = normalizeOutputSections("Output:\n5\n- note about it", "Output:");
    expect(fixed).toContain("```text\n5\n```");
    expect(fixed).toContain("- note about it");
  });

  it("leaves code fences untouched", () => {
    const text = "```python\nOutput:\nprint(1)\n```";
    expect(normalizeOutputSections(text, "Вывод:")).toBe(text);
  });
});
