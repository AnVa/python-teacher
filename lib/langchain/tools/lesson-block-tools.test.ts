import { describe, expect, it, vi } from "vitest";
import { lessonBlockFromToolCall, quizTool } from "./lesson-block-tools";
import { runPythonTool } from "./run-python-tool";

vi.mock("@/lib/python/runner", () => ({
  runPythonCode: vi.fn(async (code: string) => ({ stdout: `ran ${code}`, stderr: "", exitCode: 0, timedOut: false, skipped: false })),
}));

const body = (text: string | null) => (text ? JSON.parse(text.replace(/^\s*```\w+\n|\n```\s*$/g, "")) : null);

describe("lessonBlockFromToolCall", () => {
  it("writes the call's arguments as a fenced block of the same name", () => {
    const text = lessonBlockFromToolCall("quiz", { question: "Q?", options: ["a", "b"], correctIndex: 0 });
    expect(text).toMatch(/^\n\n```quiz\n/);
    expect(text).toMatch(/\n```\n\n$/);
    expect(body(text)).toEqual({ question: "Q?", options: ["a", "b"], correctIndex: 0 });
    expect(lessonBlockFromToolCall("exercise", { instructions: "Do", starterCode: "" })).toContain("```exercise");
  });

  it("restores a quiz whose options string swallowed the rest of the object", () => {
    const stuffed = '["a", "b"], "correctIndex": 1, "explanation": "because"}';
    expect(body(lessonBlockFromToolCall("quiz", { question: "Q?", options: stuffed }))).toEqual({
      question: "Q?",
      options: ["a", "b"],
      correctIndex: 1,
      explanation: "because",
    });
    expect(body(lessonBlockFromToolCall("quiz", { question: "Q?", options: '["a", "b"], "correctIndex": 1' }))?.correctIndex).toBe(1);
    expect(body(lessonBlockFromToolCall("quiz", { options: '["a","b"]}' }))).toEqual({ options: ["a", "b"] });
  });

  it("keeps the plain form when the options text cannot be put back together", () => {
    expect(body(lessonBlockFromToolCall("quiz", { question: "Q?", options: "[broken" }))).toEqual({ question: "Q?", options: "[broken" });
  });

  it("refuses other tools and arguments that are not an object", () => {
    expect(lessonBlockFromToolCall("run_python", { code: "x" })).toBeNull();
    expect(lessonBlockFromToolCall("quiz", null)).toBeNull();
    expect(lessonBlockFromToolCall("quiz", "text")).toBeNull();
  });
});

describe("the tools", () => {
  it("quiz answers that the block was inserted, whatever it is given", async () => {
    expect(await quizTool.invoke({ anything: 1 })).toContain("inserted into your reply");
  });

  it("run_python returns the result of the run as JSON", async () => {
    const answer = await runPythonTool.invoke({ code: "print(1)" });
    expect(JSON.parse(String(answer))).toEqual({ stdout: "ran print(1)", stderr: "", exitCode: 0, timedOut: false });
  });
});
