import { describe, expect, it } from "vitest";
import { completeJsonPrefix, renderReview } from "./review-stream";

describe("renderReview", () => {
  it("writes the verdict, problems and tips as markdown", () => {
    const text = renderReview({
      verdict: "Almost there.",
      problems: [{ issue: "The loop misses the last item.", fixed_code: "for i in range(n + 1):\n    pass" }],
      tips: [
        {
          about: "range(n)",
          why: "stops before n.",
          example: "list(range(3))",
          later_note: "generators — you will study it in the topic 'Generators'",
        },
      ],
    });
    expect(text).toBe(
      [
        "Almost there.",
        "- The loop misses the last item.",
        "```python\nfor i in range(n + 1):\n    pass\n```",
        "- `range(n)` — stops before n.",
        "```py\nlist(range(3))\n```",
        "💡 generators — you will study it in the topic 'Generators'",
      ].join("\n\n")
    );
  });

  it("puts a plain phrase in bold and a code construct in backticks", () => {
    const text = renderReview({
      tips: [
        { about: "early return", why: "keeps it flat." },
        { about: "x = 1", why: "assigns." },
      ],
    });
    expect(text).toContain("- **early return** — keeps it flat.");
    expect(text).toContain("- `x = 1` — assigns.");
  });

  it("skips empty problems and tips, and null examples", () => {
    const text = renderReview({
      verdict: "Ok.",
      problems: [{ issue: "", fixed_code: "x" }],
      tips: [
        { about: "", why: "w" },
        { about: "a", why: "" },
        { about: "t", why: "w", example: null },
      ],
    });
    expect(text).toBe("Ok.\n\n- **t** — w");
  });

  it("removes a fence the model put around a snippet", () => {
    const text = renderReview({ tips: [{ about: "f()", why: "w", example: "```python\nf()\n```" }] });
    expect(text).toContain("```py\nf()\n```");
    expect(text).not.toContain("```python");
  });

  it("keeps the backticks of a tip title that has code inside a phrase", () => {
    const tip = (about: string) => renderReview({ tips: [{ about, why: "w" }] });
    expect(tip("The `for` loop and `yield`")).toBe("- **The `for` loop and `yield`** — w");
    expect(tip("`x = 1`")).toBe("- `x = 1` — w");
    expect(tip("Generators")).toBe("- **Generators** — w");
  });

  it("is empty for an empty review", () => {
    expect(renderReview({})).toBe("");
  });

  it("only appends as the data grows, so it can be streamed", () => {
    const full = { verdict: "V.", problems: [{ issue: "P1", fixed_code: null }], tips: [{ about: "t", why: "w" }] };
    const states = [{ verdict: "V." }, { verdict: "V.", problems: [{ issue: "P1", fixed_code: null }] }, full];
    const texts = states.map(renderReview);
    expect(texts[1].startsWith(texts[0])).toBe(true);
    expect(texts[2].startsWith(texts[1])).toBe(true);
  });
});

describe("completeJsonPrefix", () => {
  it("returns null while nothing is complete", () => {
    expect(completeJsonPrefix("")).toBeNull();
    expect(completeJsonPrefix('{"verdict": "Almost th')).toBeNull();
  });

  it("returns what is certain: values that are finished", () => {
    expect(
      completeJsonPrefix(
        '{"verdict": "Done.", "problems": [{"issue": "Bug", "fixed_code": null}], "tips": [{"about": "x", "why": "unfinish'
      )
    ).toEqual({
      verdict: "Done.",
      problems: [{ issue: "Bug", fixed_code: null }],
      tips: [{ about: "x" }],
    });
  });

  it("closes the open brackets of the finished part", () => {
    expect(completeJsonPrefix('{"tips": [{"about": "a", "why": "b", "example": "ex", "later_note": "no')).toEqual({
      tips: [{ about: "a", why: "b", example: "ex" }],
    });
  });

  it("handles escaped quotes inside a finished string", () => {
    expect(completeJsonPrefix('{"verdict": "say \\"hi\\"", "problems": []')).toEqual({ verdict: 'say "hi"' });
  });
});
