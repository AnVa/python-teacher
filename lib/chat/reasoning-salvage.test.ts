import { describe, expect, it } from "vitest";
import { extractDraftFromReasoning, isLikelyTruncatedReply } from "./reasoning-salvage";

describe("isLikelyTruncatedReply", () => {
  it("is false for an empty or complete reply", () => {
    expect(isLikelyTruncatedReply("")).toBe(false);
    expect(isLikelyTruncatedReply("## Title\n\nSome text.\n\n```python\nx = 1\n```")).toBe(false);
  });

  it("is true for an unclosed code fence", () => {
    expect(isLikelyTruncatedReply("Text\n\n```python\nx = 1")).toBe(true);
  });

  it("is true for a heading with nothing after it", () => {
    expect(isLikelyTruncatedReply("Text\n\n## Next section")).toBe(true);
  });

  it("is false for a heading in the middle", () => {
    expect(isLikelyTruncatedReply("## Title\n\nBody")).toBe(false);
  });

  it("does not take a # comment inside a closed block for a heading", () => {
    expect(isLikelyTruncatedReply("Text\n\n```python\n# comment\n```")).toBe(false);
  });
});

describe("extractDraftFromReasoning", () => {
  it("returns the reasoning unchanged when it has no draft marker", () => {
    expect(extractDraftFromReasoning("just thinking about things")).toBe("just thinking about things");
  });

  it("starts at the first heading", () => {
    const reasoning = "Let me think about this.\n\n## Loops\n\nA loop repeats.\n\nMore text.";
    expect(extractDraftFromReasoning(reasoning)).toBe("## Loops\n\nA loop repeats.\n\nMore text.");
  });

  it("starts at the last copy when the model repeats its first heading in a final draft", () => {
    const reasoning = "## Loops\n\nfirst try\n\nLet me redo it.\n\n## Loops\n\nfinal text";
    expect(extractDraftFromReasoning(reasoning)).toBe("## Loops\n\nfinal text");
  });

  it("drops planning paragraphs at the end", () => {
    const reasoning = "## Loops\n\nA loop repeats.\n\nLet me double-check the constraints now.";
    expect(extractDraftFromReasoning(reasoning)).toBe("## Loops\n\nA loop repeats.");
  });

  it("starts at a quiz fence when there is no heading", () => {
    const reasoning = 'Thinking...\n\n```quiz\n{"question": "q"}\n```';
    expect(extractDraftFromReasoning(reasoning).startsWith("```quiz")).toBe(true);
  });

  it("ignores a # comment inside a code block when looking for a heading", () => {
    const reasoning = "Plan.\n\n```python\n# not a heading\n```\n\n## Real\n\nBody";
    expect(extractDraftFromReasoning(reasoning).startsWith("## Real")).toBe(true);
  });
});
