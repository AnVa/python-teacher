import { describe, expect, it } from "vitest";
import { MIN_ATTEMPTS_FOR_COMPLETED } from "../schema";
import { checkCompletionGate, type GateInput } from "./completion-gate";

const base = (over: Partial<GateInput> = {}): GateInput => ({
  finalAttempts: 10,
  englishProfile: true,
  subtopic: "a, b, c, d, e",
  facetPlanText: "a\nb\nc\nd\ne",
  coveredText: "a, b, c, d, e",
  confirmedAspects: ["a", "b", "c", "d", "e"],
  ...over,
});

describe("checkCompletionGate", () => {
  it("allows a topic whose parts are all explained and confirmed", () => {
    expect(checkCompletionGate(base())).toEqual({ allowed: true });
  });

  it("refuses too few attempts, whatever else is true", () => {
    const verdict = checkCompletionGate(base({ finalAttempts: MIN_ATTEMPTS_FOR_COMPLETED - 1 }));
    expect(verdict.allowed).toBe(false);
  });

  it("needs every part explained", () => {
    const verdict = checkCompletionGate(base({ coveredText: "a, b, c, d" }));
    expect(verdict).toMatchObject({ allowed: false });
    expect(!verdict.allowed && verdict.reason).toContain("not yet explained: e");
  });

  it("lets a student finish with most parts confirmed, not all (80% of 5 is 4)", () => {
    expect(checkCompletionGate(base({ confirmedAspects: ["a", "b", "c", "d"] }))).toEqual({ allowed: true });
  });

  it("refuses when too few parts are confirmed, and says which are open", () => {
    const verdict = checkCompletionGate(base({ finalAttempts: 4, confirmedAspects: ["a", "b", "c"] }));
    expect(verdict.allowed).toBe(false);
    expect(!verdict.allowed && verdict.reason).toContain("still open: d, e");
  });

  it("accepts half of the parts once the student has practised a lot", () => {
    const manyAttempts = base({ finalAttempts: 40, confirmedAspects: ["a", "b", "c"] });
    expect(checkCompletionGate(manyAttempts)).toEqual({ allowed: true });
  });

  it("does not count a substring as a confirmed part", () => {
    const verdict = checkCompletionGate(
      base({
        finalAttempts: 3,
        subtopic: "int, print formatting",
        facetPlanText: "int\nprint formatting",
        coveredText: "int, print formatting",
        confirmedAspects: ["print formatting"],
      })
    );
    expect(verdict.allowed).toBe(false);
  });

  it("lets a non-English profile without a plan through the attempts rule only", () => {
    expect(checkCompletionGate(base({ englishProfile: false, facetPlanText: "", coveredText: "", confirmedAspects: [] }))).toEqual({
      allowed: true,
    });
  });
});
