import { describe, expect, it } from "vitest";
import { isValidName, sameName } from "./names";

describe("isValidName", () => {
  it.each(["calculator", "main.py", "мой тест 2", "a-b_c.txt", "_x"])("accepts %j", (name) => expect(isValidName(name)).toBe(true));

  it.each(["", ".", "..", ".env", "a/b", "a\\b", "x ", "x.", "CON", "nul.txt", "a:b", "a\nb", "x".repeat(61)])("refuses %j", (name) =>
    expect(isValidName(name)).toBe(false)
  );
});

it("treats names that are one folder on macOS or Windows as the same", () => {
  expect(sameName("Тест", "тест")).toBe(true);
  expect(sameName("й", "й")).toBe(true);
  expect(sameName("a", "b")).toBe(false);
});
