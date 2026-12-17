import { describe, expect, it, vi } from "vitest";
import { finishedParagraphs, followFirstStep, previewFirstStep } from "./preview";

const paragraph = "A loop repeats actions for every item of a collection, so you never count the items by hand. ".repeat(2).trim();
const code = "```python\nfor n in [1, 2]:\n\n    print(n)\n```";

describe("finishedParagraphs", () => {
  it("leaves out a paragraph that is still being written", () => {
    expect(finishedParagraphs("One.\n\nTwo is not fin")).toBe("One.\n\n");
    expect(finishedParagraphs("One is not fin")).toBe("");
  });

  it("shows a code block only when it is closed, also with blank lines in it", () => {
    expect(finishedParagraphs("One.\n\n```python\na = 1\n\nb = 2\n")).toBe("One.\n\n");
    expect(finishedParagraphs(`One.\n\n${code}\nNext`)).toBe(`One.\n\n${code}\n`);
  });

  it("ends where a quiz or an exercise opens", () => {
    expect(finishedParagraphs('One.\n```quiz\n{"question": "q"}\n```\n\nMore.\n\n')).toBe("One.\n");
    expect(finishedParagraphs("One.\n\n```exercise\n{")).toBe("One.\n\n");
  });
});

describe("previewFirstStep", () => {
  it("is null for text that is too short, not counting headings", () => {
    expect(previewFirstStep("A loop\n\n")).toBeNull();
    expect(previewFirstStep("## A heading that is long enough to pass the limit if headings counted as text to read\n\n")).toBeNull();
  });

  it("is the theory written so far", () => {
    expect(previewFirstStep(`${paragraph}\n\n`)).toBe(paragraph);
  });
});

describe("followFirstStep", () => {
  const type = (text: string) => {
    const show = vi.fn();
    const onChunk = followFirstStep(show);
    for (let i = 1; i <= text.length; i++) onChunk(text.slice(0, i));
    return show.mock.calls.map(([markdown]) => markdown as string);
  };

  it("shows the first screen growing by whole paragraphs", () => {
    const shown = type(`${paragraph}\n\n${code}\n\nThe loop prints both numbers.\n\n\`\`\`quiz\n{"question": "q"}\n\`\`\`\n`);
    expect(shown).toEqual([paragraph, `${paragraph}\n\n${code}`, `${paragraph}\n\n${code}\n\nThe loop prints both numbers.`]);
  });

  it("shows nothing for a reply that starts with a quiz", () => {
    expect(type('```quiz\n{"question": "q"}\n```\n\n')).toEqual([]);
  });
});
