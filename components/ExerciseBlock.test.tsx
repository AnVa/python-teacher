// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ExerciseBlock from "./ExerciseBlock";

const deps = vi.hoisted(() => ({ run: vi.fn(), streamChatRequest: vi.fn(), verifyMarkdownCode: vi.fn(), fetch: vi.fn() }));
vi.mock("@/lib/chat/stream-chat", () => ({ streamChatRequest: deps.streamChatRequest }));
vi.mock("@/lib/lesson/requests", () => ({ verifyMarkdownCode: deps.verifyMarkdownCode }));
vi.mock("./CodeEditor", () => ({
  default: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => (
    <textarea data-testid="editor" value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock("./Markdown", () => ({ default: ({ markdown }: { markdown: string }) => <div data-testid="content">{markdown}</div> }));
vi.mock("./InteractiveConsole", async () => {
  const React = await import("react");
  return {
    default: React.forwardRef((_props: unknown, ref: React.Ref<unknown>) => {
      React.useImperativeHandle(ref, () => ({ run: deps.run }));
      return <div data-testid="console" />;
    }),
  };
});

const ok = { stdout: "5\n", stderr: "", exitCode: 0, timedOut: false };
const spec = { instructions: "Print 5.", starterCode: "# write here" };
const view = (props: Partial<React.ComponentProps<typeof ExerciseBlock>> = {}) =>
  render(<ExerciseBlock spec={spec} userSlug="ann" topicId="PY-1" {...props} />);
const editor = () => screen.getByTestId("editor") as HTMLTextAreaElement;
const button = (name: RegExp | string) => screen.getByRole("button", { name });
const jsonResponse = (body: unknown) => ({ ok: true, json: async () => body });

beforeEach(() => {
  deps.run.mockReset().mockResolvedValue(ok);
  deps.streamChatRequest.mockReset().mockResolvedValue("Good work.");
  deps.verifyMarkdownCode.mockReset().mockImplementation(async (text: string) => text);
  deps.fetch.mockReset();
  vi.stubGlobal("fetch", deps.fetch);
});

describe("ExerciseBlock", () => {
  it("shows the task and the starter code", () => {
    view();
    expect(screen.getByTestId("content").textContent).toBe("Print 5.");
    expect(editor().value).toBe("# write here");
  });

  it("does not make code in the task text runnable", () => {
    view({ spec: { instructions: "Call:\n```python\nf(1)\n```" } });
    expect(screen.getByTestId("content").textContent).toContain("```py\n");
  });

  it("starts from a placeholder in the profile's language when there is no starter", () => {
    view({ spec: { instructions: "Print 5." }, language: "Russian" });
    expect(editor().value).toContain("#");
    expect(editor().value).not.toBe("");
  });

  it("tells the page about every change of the code, the typed ones too", () => {
    const onCodeChange = vi.fn();
    view({ onCodeChange });
    expect(onCodeChange).toHaveBeenLastCalledWith("# write here");
    fireEvent.change(editor(), { target: { value: "print(5)" } });
    expect(onCodeChange).toHaveBeenLastCalledWith("print(5)");
  });

  it("replaces an untouched starter when a new one arrives, but keeps what the student typed", () => {
    const { rerender } = view();
    rerender(<ExerciseBlock spec={{ ...spec, starterCode: "# new starter" }} userSlug="ann" topicId="PY-1" />);
    expect(editor().value).toBe("# new starter");
    fireEvent.change(editor(), { target: { value: "my code" } });
    rerender(<ExerciseBlock spec={{ ...spec, starterCode: "# third starter" }} userSlug="ann" topicId="PY-1" />);
    expect(editor().value).toBe("my code");
  });
});

describe("ExerciseBlock: run", () => {
  it("runs the code in the console", async () => {
    view();
    fireEvent.change(editor(), { target: { value: "print(5)" } });
    await userEvent.click(button("▶ Run"));
    expect(deps.run).toHaveBeenCalledWith("print(5)");
  });

  it("does not ask the tutor for anything", async () => {
    view();
    await userEvent.click(button("▶ Run"));
    expect(deps.streamChatRequest).not.toHaveBeenCalled();
  });
});

describe("ExerciseBlock: check", () => {
  it("runs the code, then asks the tutor to review it with the real result, and shows the review", async () => {
    const onChecked = vi.fn();
    deps.streamChatRequest.mockResolvedValue("Nice.\n\n- a tip");
    view({ onChecked, facet: "loops" });
    await userEvent.click(button(/Check/));
    await waitFor(() => expect(onChecked).toHaveBeenCalled());
    const [body] = deps.streamChatRequest.mock.calls[0] as [{ user: string; message: string; context: Record<string, unknown> }];
    expect(body.user).toBe("ann");
    expect(body.context).toMatchObject({
      topicId: "PY-1",
      facet: "loops",
      codeBuffer: "# write here",
      lastRunResult: { stdout: "5\n", stderr: "", exitCode: 0 },
      exerciseReview: { task: "Print 5.", inputs: [], language: "English" },
      isFreeChat: false,
      disableThinking: true,
    });
    expect(screen.getByText("Tutor's feedback")).toBeTruthy();
    expect(screen.getAllByTestId("content").some((c) => c.textContent?.includes("a tip"))).toBe(true);
  });

  it("treats the review as free chat when progress is not tracked", async () => {
    view({ trackProgress: false });
    await userEvent.click(button(/Check/));
    await waitFor(() => expect(deps.streamChatRequest).toHaveBeenCalled());
    expect((deps.streamChatRequest.mock.calls[0][0] as { context: { isFreeChat: boolean } }).context.isFreeChat).toBe(true);
  });

  it("does not ask for a review of a program that fails, and says to fix the error first", async () => {
    deps.run.mockResolvedValue({ stdout: "", stderr: "NameError", exitCode: 1, timedOut: false });
    const onChecked = vi.fn();
    view({ onChecked });
    await userEvent.click(button(/Check/));
    await waitFor(() => expect(onChecked).toHaveBeenCalled());
    expect(deps.streamChatRequest).not.toHaveBeenCalled();
    expect(screen.getByText(/Fix the error/i)).toBeTruthy();
  });

  it("does not ask for a review of a program that timed out", async () => {
    deps.run.mockResolvedValue({ stdout: "", stderr: "", exitCode: null, timedOut: true });
    view();
    await userEvent.click(button(/Check/));
    await waitFor(() => expect(screen.getByText(/Fix the error/i)).toBeTruthy());
    expect(deps.streamChatRequest).not.toHaveBeenCalled();
  });

  it("asks for sample inputs for a program that uses input(), and runs it with them", async () => {
    deps.fetch.mockResolvedValue(jsonResponse({ inputs: ["Ann", "30"] }));
    view({ spec: { instructions: "Ask a name.", starterCode: "name = input()" } });
    await userEvent.click(button(/Check/));
    await waitFor(() => expect(deps.run).toHaveBeenCalled());
    expect(deps.fetch).toHaveBeenCalledWith("/api/sample-inputs", expect.objectContaining({ method: "POST" }));
    expect(deps.run).toHaveBeenCalledWith("name = input()", { inputs: ["Ann", "30"] });
    await waitFor(() => expect(deps.streamChatRequest).toHaveBeenCalled());
    expect(
      (deps.streamChatRequest.mock.calls[0][0] as { context: { exerciseReview: { inputs: string[] } } }).context.exerciseReview.inputs
    ).toEqual(["Ann", "30"]);
  });

  it("goes on without inputs when the request for them fails", async () => {
    deps.fetch.mockRejectedValue(new Error("offline"));
    view({ spec: { instructions: "Ask.", starterCode: "input()" } });
    await userEvent.click(button(/Check/));
    await waitFor(() => expect(deps.run).toHaveBeenCalledWith("input()", { inputs: [] }));
  });

  it("shows why there is no feedback when the tutor cannot be reached, and still finishes the check", async () => {
    deps.streamChatRequest.mockRejectedValue(new Error("Ollama is down"));
    const onChecked = vi.fn();
    view({ onChecked });
    await userEvent.click(button(/Check/));
    await waitFor(() => expect(onChecked).toHaveBeenCalled());
    expect(
      screen.getAllByTestId("content").some((c) => c.textContent?.includes("Could not get feedback from the tutor (Ollama is down)"))
    ).toBe(true);
  });

  it("shows the review after the code in it was checked on the server", async () => {
    deps.streamChatRequest.mockResolvedValue("raw review");
    deps.verifyMarkdownCode.mockResolvedValue("fixed review");
    view();
    await userEvent.click(button(/Check/));
    await waitFor(() => expect(screen.getAllByTestId("content").some((c) => c.textContent === "fixed review")).toBe(true));
  });
});

describe("ExerciseBlock: suggest a solution", () => {
  const suggest = async (solution: unknown) => {
    deps.fetch.mockResolvedValue(jsonResponse({ solution }));
    view();
    await userEvent.click(button(/Suggest a solution/));
  };

  it("puts the checked solution into the editor", async () => {
    await suggest({ code: "print(5)", confirmed: true });
    await waitFor(() => expect(editor().value).toBe("print(5)"));
    expect(deps.fetch).toHaveBeenCalledWith("/api/suggest-solution", expect.objectContaining({ body: JSON.stringify(spec) }));
    expect(screen.queryByText(/not sure/)).toBeNull();
  });

  it("says so when the solution may not meet the task", async () => {
    await suggest({ code: "print(6)", confirmed: false });
    await waitFor(() => expect(screen.getByText(/not sure that this solution meets every requirement/)).toBeTruthy());
    expect(editor().value).toBe("print(6)");
  });

  it("leaves the code as it was when no solution works", async () => {
    await suggest(null);
    await waitFor(() => expect(screen.getByText(/doesn.t work, so it wasn.t put in the editor/)).toBeTruthy());
    expect(editor().value).toBe("# write here");
  });

  it("keeps the code when the server does not answer", async () => {
    deps.fetch.mockRejectedValue(new Error("offline"));
    view();
    await userEvent.click(button(/Suggest a solution/));
    await waitFor(() => expect((button(/Suggest a solution/) as HTMLButtonElement).disabled).toBe(false));
    expect(editor().value).toBe("# write here");
  });
});
