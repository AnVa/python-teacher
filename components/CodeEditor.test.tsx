// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CodeEditor from "./CodeEditor";

const monaco = vi.hoisted(() => ({ props: null as null | Record<string, unknown>, config: vi.fn() }));
vi.mock("@monaco-editor/react", () => ({
  default: (props: Record<string, unknown>) => {
    monaco.props = props;
    return <div data-testid="monaco" />;
  },
  loader: { config: monaco.config },
}));

beforeEach(() => {
  monaco.props = null;
});

const props = () => monaco.props as Record<string, unknown>;

describe("CodeEditor", () => {
  it("loads Monaco from the app's own folder, not from the internet", async () => {
    vi.resetModules();
    monaco.config.mockClear();
    await import("./CodeEditor");
    expect(monaco.config).toHaveBeenCalledWith({ paths: { vs: "/monaco/vs" } });
  });

  it("edits Python in a dark editor with the value it is given", () => {
    render(<CodeEditor value="x = 1" onChange={() => {}} />);
    expect(monaco.props).toMatchObject({ value: "x = 1", language: "python", theme: "vs-dark", height: "260px" });
  });

  it("passes changes on, and an empty value instead of undefined", () => {
    const onChange = vi.fn();
    render(<CodeEditor value="" onChange={onChange} />);
    (props().onChange as (v?: string) => void)("print(1)");
    (props().onChange as (v?: string) => void)(undefined);
    expect(onChange.mock.calls).toEqual([["print(1)"], [""]]);
  });

  it("underlines a problem, at most on the last line, and removes the mark", () => {
    const model = { getLineCount: () => 2, getLineFirstNonWhitespaceColumn: () => 5, getLineMaxColumn: () => 9 };
    const setModelMarkers = vi.fn();
    const editor = { getModel: () => model };
    const api = { MarkerSeverity: { Error: 8 }, editor: { setModelMarkers } };
    const view = (problem: { line: number; message: string } | null) => <CodeEditor value="" onChange={() => {}} problem={problem} />;
    const { rerender } = render(view({ line: 7, message: "SyntaxError" }));
    act(() => (props().onMount as (e: unknown, m: unknown) => void)(editor, api));
    expect(setModelMarkers.mock.lastCall?.[2]).toMatchObject([
      { startLineNumber: 2, startColumn: 5, endColumn: 9, message: "SyntaxError" },
    ]);
    rerender(view(null));
    expect(setModelMarkers.mock.lastCall?.[2]).toEqual([]);
  });

  it("uses the given height", () => {
    render(<CodeEditor value="" onChange={() => {}} height="400px" />);
    expect(monaco.props?.height).toBe("400px");
  });

  it("grows with its content between the given limits", () => {
    let contentHeight = 30;
    let onSize: () => void = () => {};
    const editor = { getContentHeight: () => contentHeight, onDidContentSizeChange: (fn: () => void) => (onSize = fn) };
    render(<CodeEditor value="" onChange={() => {}} autoHeight={{ min: 90, max: 300 }} />);
    expect(monaco.props?.height).toBe("90px");
    act(() => (props().onMount as (e: unknown) => void)(editor));
    expect(monaco.props?.height).toBe("90px");
    contentHeight = 150;
    act(() => onSize());
    expect(monaco.props?.height).toBe("150px");
    contentHeight = 5000;
    act(() => onSize());
    expect(monaco.props?.height).toBe("300px");
  });
});
