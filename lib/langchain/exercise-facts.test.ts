import { describe, expect, it } from "vitest";
import { missingRequiredKeywords } from "./exercise-facts";

describe("missingRequiredKeywords", () => {
  it("finds a keyword the task names in backticks that the code never uses", () => {
    expect(missingRequiredKeywords("Use the `or` operator to combine the checks.", "if a:\n    pass\nelif b:\n    pass")).toEqual(["or"]);
  });

  it("is empty when the code uses the keyword", () => {
    expect(missingRequiredKeywords("Use the `or` operator.", "ok = a or b")).toEqual([]);
  });

  it("does not take a word inside a longer word or a string or a comment for a use", () => {
    expect(missingRequiredKeywords("Use `or`.", "color = 1")).toEqual(["or"]);
    expect(missingRequiredKeywords("Use `or`.", "x = 'a or b'")).toEqual(["or"]);
    expect(missingRequiredKeywords("Use `or`.", "x = 1  # or something")).toEqual(["or"]);
  });

  it("looks only at keywords, not at any word in backticks", () => {
    expect(missingRequiredKeywords("Call `total` and print it.", "print(1)")).toEqual([]);
  });

  it("lists every missing keyword once", () => {
    expect(missingRequiredKeywords("Use `for` and `while`, and `for` again.", "x = 1")).toEqual(["for", "while"]);
  });

  it("is empty when the task names nothing", () => {
    expect(missingRequiredKeywords("Print a number.", "x = 1")).toEqual([]);
  });
});
