import { describe, expect, it } from "vitest";
import {
  EXTRA_PRACTICE_ROUNDS,
  exerciseScore,
  MASTERY_SHARE,
  MASTERY_SHARE_AFTER_PRACTICE,
  MISSING_CONSTRUCT_CAP,
  practiceExhausted,
  QUIZ_PASS_SHARE,
  quizScore,
} from "./mastery";

describe("mastery constants", () => {
  it("keep the order the rules rely on", () => {
    expect(MASTERY_SHARE).toBeGreaterThan(MASTERY_SHARE_AFTER_PRACTICE);
    expect(MASTERY_SHARE).toBeLessThanOrEqual(1);
    expect(QUIZ_PASS_SHARE).toBe(0.5);
  });
});

describe("practiceExhausted", () => {
  it("needs two attempts per part plus the extra rounds", () => {
    expect(practiceExhausted(2 * 3 + EXTRA_PRACTICE_ROUNDS - 1, 3)).toBe(false);
    expect(practiceExhausted(2 * 3 + EXTRA_PRACTICE_ROUNDS, 3)).toBe(true);
    expect(practiceExhausted(100, 3)).toBe(true);
  });

  it("scales with the number of parts", () => {
    expect(practiceExhausted(9, 1)).toBe(true);
    expect(practiceExhausted(9, 5)).toBe(false);
  });
});

describe("exerciseScore", () => {
  it("is 1 when the program did not run, whatever else is claimed", () => {
    expect(exerciseScore({ ran: false, met: 4, total: 4, missingConstruct: false })).toBe(1);
  });

  it("is the rounded share of requirements met, on a 1-10 scale", () => {
    expect(exerciseScore({ ran: true, met: 4, total: 4, missingConstruct: false })).toBe(10);
    expect(exerciseScore({ ran: true, met: 3, total: 4, missingConstruct: false })).toBe(8);
    expect(exerciseScore({ ran: true, met: 2, total: 3, missingConstruct: false })).toBe(7);
    expect(exerciseScore({ ran: true, met: 1, total: 2, missingConstruct: false })).toBe(5);
  });

  it("never goes below 1, also when nothing is met or nothing was listed", () => {
    expect(exerciseScore({ ran: true, met: 0, total: 4, missingConstruct: false })).toBe(1);
    expect(exerciseScore({ ran: true, met: 0, total: 0, missingConstruct: false })).toBe(1);
  });

  it("caps a solution that lacks the construct the task names", () => {
    expect(exerciseScore({ ran: true, met: 4, total: 4, missingConstruct: true })).toBe(MISSING_CONSTRUCT_CAP);
    expect(exerciseScore({ ran: true, met: 0, total: 4, missingConstruct: true })).toBe(1);
  });
});

describe("quizScore", () => {
  it("is the share of right answers on a 1-10 scale", () => {
    expect(quizScore(10, 10)).toBe(10);
    expect(quizScore(1, 2)).toBe(5);
    expect(quizScore(2, 3)).toBe(7);
  });

  it("is at least 1, and 1 for an empty quiz", () => {
    expect(quizScore(0, 5)).toBe(1);
    expect(quizScore(0, 0)).toBe(1);
  });
});
