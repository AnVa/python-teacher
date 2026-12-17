import { describe, expect, it } from "vitest";
import { findTextToolCalls, stripTextToolCalls } from "./text-tool-calls";

describe("findTextToolCalls", () => {
  it("finds a call the model wrote as text, with its arguments and position", () => {
    const text = 'Sure. update_progress(id="PY-1", status="done") Done.';
    const [call] = findTextToolCalls(text);
    expect(call).toMatchObject({ name: "update_progress", argsText: 'id="PY-1", status="done"' });
    expect(text.slice(call.start, call.end)).toBe('update_progress(id="PY-1", status="done")');
  });

  it("finds several calls", () => {
    expect(findTextToolCalls("run_python(code='1') then web_search(query='x')").map((c) => c.name)).toEqual(["run_python", "web_search"]);
  });

  it("is not fooled by parentheses and quotes inside the arguments", () => {
    const [call] = findTextToolCalls('run_python(code="print(\\"a)b\\")") tail');
    expect(call.argsText).toBe('code="print(\\"a)b\\")"');
  });

  it("handles nested parentheses", () => {
    const [call] = findTextToolCalls("run_python(code=f(g(1)))");
    expect(call.argsText).toBe("code=f(g(1))");
  });

  it("leaves an unfinished call alone", () => {
    expect(findTextToolCalls("run_python(code='print(1)")).toEqual([]);
  });

  it("does not take other function calls or words that merely contain a tool name for a call", () => {
    expect(findTextToolCalls("print(1) my_run_python(2)")).toEqual([]);
  });
});

describe("stripTextToolCalls", () => {
  it("removes the calls and tidies the blank lines", () => {
    expect(stripTextToolCalls("Before.\n\nrun_python(code='1')\n\n\nAfter.")).toBe("Before.\n\nAfter.");
  });

  it("returns the text unchanged when there is no call", () => {
    expect(stripTextToolCalls("Nothing here.")).toBe("Nothing here.");
  });
});
