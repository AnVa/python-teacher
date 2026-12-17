import { describe, expect, it } from "vitest";
import { findRepetitionCutoff, occursAtLeast } from "./repetition";

describe("occursAtLeast", () => {
  it("counts overlapping occurrences", () => {
    expect(occursAtLeast("aaaa", "aa", 3)).toBe(true);
    expect(occursAtLeast("aaaa", "aa", 4)).toBe(false);
  });

  it("is false when the window is not there", () => {
    expect(occursAtLeast("abc", "x", 1)).toBe(false);
  });
});

describe("findRepetitionCutoff", () => {
  const sentence = "The loop variable holds the current element of the collection on every single pass through the loop body now. ";

  it("returns null for ordinary text", () => {
    const text = Array.from({ length: 30 }, (_, i) => `Sentence number ${i} says something different about topic ${i * 7}.`).join(" ");
    expect(findRepetitionCutoff(text)).toBeNull();
  });

  it("returns null for short text", () => {
    expect(findRepetitionCutoff("short")).toBeNull();
  });

  it("finds a long passage repeated three times and cuts at the second copy", () => {
    const text = `Intro paragraph that is written once. ${sentence.repeat(4)}`;
    const cut = findRepetitionCutoff(text);
    expect(cut).not.toBeNull();
    expect(text.slice(0, cut as number)).toContain("Intro paragraph");
    expect(cut as number).toBeLessThan(text.length - sentence.length);
    expect((text.slice(0, cut as number).match(/The loop variable holds/g) ?? []).length).toBeLessThanOrEqual(2);
  });

  it("finds a short phrase repeated many times", () => {
    const phrase = "and then the next step is done. ";
    const text = `Start. ${phrase.repeat(8)}`;
    expect(findRepetitionCutoff(text)).not.toBeNull();
  });

  it("ignores a sparse tail made of blanks", () => {
    expect(findRepetitionCutoff(`text ${" ".repeat(900)}`)).toBeNull();
  });
});
