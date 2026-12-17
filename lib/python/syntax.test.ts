import { describe, expect, it } from "vitest";
import { checkPythonSyntax, isValidPythonSyntax } from "./syntax";

describe("checkPythonSyntax", () => {
  it("accepts valid code and never runs it", async () => {
    expect(await checkPythonSyntax("import os\nos.remove('/nonexistent-should-not-run')\nprint(1)")).toEqual({ valid: true });
  });

  it("reports the error line of invalid code", async () => {
    const result = await checkPythonSyntax("def broken(:\n    pass");
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/SyntaxError/);
  });

  it("reports an indentation problem", async () => {
    const result = await checkPythonSyntax("if True:\nprint(1)");
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/IndentationError|SyntaxError/);
    expect(result.line).toBe(2);
  });

  it("treats empty code as valid", async () => {
    expect(await isValidPythonSyntax("")).toBe(true);
  });

  it("is a boolean shortcut", async () => {
    expect(await isValidPythonSyntax("x = (")).toBe(false);
    expect(await isValidPythonSyntax("x = 1")).toBe(true);
  });
});
