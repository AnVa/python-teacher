// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ChatPanel from "./ChatPanel";

const deps = vi.hoisted(() => ({ streamChatRequest: vi.fn(), verifyMarkdownCode: vi.fn() }));
vi.mock("@/lib/chat/stream-chat", () => ({ streamChatRequest: deps.streamChatRequest }));
vi.mock("@/lib/lesson/requests", () => ({ verifyMarkdownCode: deps.verifyMarkdownCode }));
vi.mock("./LessonContent", () => ({
  default: ({ markdown, streaming }: { markdown: string; streaming: boolean }) => (
    <div data-testid="reply" data-streaming={String(streaming)}>
      {markdown}
    </div>
  ),
}));

const box = () => screen.getByRole("textbox") as HTMLTextAreaElement;
const sendButton = () => screen.getByRole("button", { name: "Send" });

const replyWith = (text: string) =>
  deps.streamChatRequest.mockImplementation(async (_body: unknown, options: { onChunk: (t: string) => void }) => {
    options.onChunk(text);
    return text;
  });

beforeEach(() => {
  deps.streamChatRequest.mockReset();
  replyWith("An answer.");
  deps.verifyMarkdownCode.mockReset().mockImplementation(async (text: string) => text);
  // frames are run at once, so that streamed text shows up without waiting for a real animation frame
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => setTimeout(() => fn(0), 0) as unknown as number);
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  Element.prototype.scrollTo = vi.fn();
});

describe("ChatPanel", () => {
  it("invites a question in the language of the profile", () => {
    render(<ChatPanel userSlug="ann" language="Spanish" />);
    expect(screen.getByText(/pregunta|duda/i)).toBeTruthy();
  });

  it("sends the question with what the student sees and shows the answer", async () => {
    render(
      <ChatPanel
        userSlug="ann"
        topicId="PY-1"
        codeBuffer="x = 1"
        lastRunResult={{ stdout: "1", stderr: "", exitCode: 0, timedOut: false }}
        screenContent="the screen"
        chatScope="b1:0"
      />
    );
    await userEvent.type(box(), "What is x?");
    await userEvent.click(sendButton());
    await waitFor(() => expect(screen.getByTestId("reply").textContent).toBe("An answer."));
    expect(screen.getByText("What is x?")).toBeTruthy();
    expect(deps.streamChatRequest.mock.calls[0][0]).toEqual({
      user: "ann",
      message: "What is x?",
      context: {
        topicId: "PY-1",
        codeBuffer: "x = 1",
        lastRunResult: { stdout: "1", stderr: "", exitCode: 0 },
        screenContent: "the screen",
        chatScope: "b1:0",
        isFreeChat: true,
      },
    });
  });

  it("sends with Enter, but Shift+Enter makes a new line", async () => {
    render(<ChatPanel userSlug="ann" />);
    await userEvent.type(box(), "line one{Shift>}{Enter}{/Shift}line two");
    expect(deps.streamChatRequest).not.toHaveBeenCalled();
    expect(box().value).toBe("line one\nline two");
    await userEvent.type(box(), "{Enter}");
    await waitFor(() => expect(deps.streamChatRequest).toHaveBeenCalledTimes(1));
    expect(deps.streamChatRequest.mock.calls[0][0].message).toBe("line one\nline two");
    expect(box().value).toBe("");
  });

  it("does not send an empty message", async () => {
    render(<ChatPanel userSlug="ann" />);
    await userEvent.type(box(), "   {Enter}");
    await userEvent.click(sendButton());
    expect(deps.streamChatRequest).not.toHaveBeenCalled();
  });

  it("cannot send while a reply is on its way", async () => {
    let finish: (text: string) => void = () => {};
    deps.streamChatRequest.mockReturnValue(new Promise<string>((resolve) => (finish = resolve)));
    render(<ChatPanel userSlug="ann" />);
    await userEvent.type(box(), "first{Enter}");
    await waitFor(() => expect(screen.getByRole("button")).toHaveProperty("disabled", true));
    await userEvent.type(box(), "second{Enter}");
    expect(deps.streamChatRequest).toHaveBeenCalledTimes(1);
    await act(async () => finish("done"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", false));
  });

  it("shows the reply as it streams in, marked as still streaming, and as finished at the end", async () => {
    let onChunk: (text: string) => void = () => {};
    let finish: (text: string) => void = () => {};
    deps.streamChatRequest.mockImplementation((_body: unknown, options: { onChunk: (t: string) => void }) => {
      onChunk = options.onChunk;
      return new Promise<string>((resolve) => (finish = resolve));
    });
    render(<ChatPanel userSlug="ann" />);
    await userEvent.type(box(), "hi{Enter}");
    await waitFor(() => expect(deps.streamChatRequest).toHaveBeenCalled());
    await act(async () => {
      onChunk("Partial");
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(screen.getByTestId("reply").textContent).toBe("Partial");
    expect(screen.getByTestId("reply").getAttribute("data-streaming")).toBe("true");
    await act(async () => {
      onChunk("Partial answer.");
      finish("Partial answer.");
    });
    await waitFor(() => expect(screen.getByTestId("reply").getAttribute("data-streaming")).toBe("false"));
    expect(screen.getByTestId("reply").textContent).toBe("Partial answer.");
  });

  it("shows the corrected text when the server repaired a code example in the reply", async () => {
    replyWith("```python\nprint(1\n```");
    deps.verifyMarkdownCode.mockResolvedValue("```python\nprint(1)\n```");
    render(<ChatPanel userSlug="ann" />);
    await userEvent.type(box(), "show me{Enter}");
    await waitFor(() => expect(screen.getByTestId("reply").textContent).toContain("print(1)\n"));
  });

  it("removes a coding task from a chat answer, which belongs to the lesson", async () => {
    replyWith('Here you go.\n```exercise\n{"instructions": "x"}\n```');
    render(<ChatPanel userSlug="ann" />);
    await userEvent.type(box(), "task{Enter}");
    await waitFor(() => expect(screen.getByTestId("reply").textContent).toBe("Here you go."));
  });

  it("shows the error when the tutor cannot answer", async () => {
    deps.streamChatRequest.mockRejectedValue(new Error("Ollama is down"));
    render(<ChatPanel userSlug="ann" />);
    await userEvent.type(box(), "hi{Enter}");
    await waitFor(() => expect(screen.getByTestId("reply").textContent).toBe("Error: Ollama is down"));
    expect(sendButton()).toBeTruthy();
  });

  it("sends the start message by itself, once", async () => {
    const { rerender } = render(<ChatPanel userSlug="ann" autoStartMessage="Explain this" />);
    await waitFor(() => expect(deps.streamChatRequest).toHaveBeenCalledTimes(1));
    expect(deps.streamChatRequest.mock.calls[0][0].message).toBe("Explain this");
    rerender(<ChatPanel userSlug="ann" autoStartMessage="Explain this again" />);
    await act(async () => {});
    expect(deps.streamChatRequest).toHaveBeenCalledTimes(1);
  });
});
