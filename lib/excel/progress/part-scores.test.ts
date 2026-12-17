import { describe, expect, it } from "vitest";
import { formatPartScores, mergePartScore, parsePartScores, partScoreValue } from "./part-scores";

describe("parsePartScores and formatPartScores", () => {
  it("round-trips the cell format", () => {
    const text = "any/all: quiz 8, exercise 5\nloops: quiz 10";
    expect(parsePartScores(text)).toEqual({ "any/all": { quiz: 8, exercise: 5 }, loops: { quiz: 10 } });
    expect(formatPartScores(parsePartScores(text))).toBe(text);
  });

  it("clamps numbers typed by hand into 1-10", () => {
    expect(parsePartScores("a: quiz 99, exercise 0")).toEqual({ a: { quiz: 10, exercise: 1 } });
  });

  it("ignores lines it cannot read", () => {
    expect(parsePartScores("nonsense\n: quiz 5\nb: nothing")).toEqual({});
    expect(parsePartScores("")).toEqual({});
  });

  it("keeps part names that contain a colon", () => {
    expect(parsePartScores("dict: get(): quiz 7")).toEqual({ "dict: get()": { quiz: 7 } });
  });
});

describe("mergePartScore", () => {
  it("keeps the best score of each kind", () => {
    let scores = mergePartScore({}, "loops", "exercise", 3);
    scores = mergePartScore(scores, "loops", "exercise", 8);
    scores = mergePartScore(scores, "loops", "exercise", 5);
    expect(scores.loops.exercise).toBe(8);
  });

  it("matches the part name regardless of case and keeps the existing spelling", () => {
    const scores = mergePartScore({ Loops: { quiz: 6 } }, " loops ", "exercise", 9);
    expect(scores).toEqual({ Loops: { quiz: 6, exercise: 9 } });
  });

  it("does not change the input", () => {
    const input = {};
    mergePartScore(input, "a", "quiz", 5);
    expect(input).toEqual({});
  });
});

describe("partScoreValue", () => {
  it("is the mean of what was scored", () => {
    expect(partScoreValue({ quiz: 8, exercise: 6 })).toBe(7);
    expect(partScoreValue({ quiz: 8 })).toBe(8);
  });

  it("is undefined when nothing was scored", () => {
    expect(partScoreValue({})).toBeUndefined();
    expect(partScoreValue(undefined)).toBeUndefined();
  });
});
