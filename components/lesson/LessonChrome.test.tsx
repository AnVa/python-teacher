// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TopicProgress } from "@/lib/excel";
import LessonChrome from "./LessonChrome";

vi.mock("@/components/ChatPanel", () => ({
  default: (props: { chatScope: string; codeBuffer?: string; screenContent: string }) => (
    <div data-testid="chat" data-scope={props.chatScope} data-code={props.codeBuffer}>
      {props.screenContent}
    </div>
  ),
}));
vi.mock("@/components/TerminalPanel", () => ({ default: () => <div data-testid="terminal" /> }));
vi.mock("@/components/TopicTree", () => ({
  default: ({ progress }: { progress: unknown[] }) => <div data-testid="tree">{progress.length} topics</div>,
}));

const view = (props: Partial<React.ComponentProps<typeof LessonChrome>> = {}) =>
  render(
    <LessonChrome
      userSlug="ann"
      topicId="PY-1"
      language="English"
      allProgress={[{ id: "PY-1" } as TopicProgress]}
      screenContent="what is on screen"
      chatScope="b1:0"
      {...props}
    />
  );
const chatDrawer = () => (screen.getByTestId("chat").closest("div[style*='position: fixed']") as HTMLElement).style;

beforeEach(() => localStorage.clear());

describe("LessonChrome", () => {
  it("shows the three floating buttons", () => {
    view();
    expect(screen.getByRole("button", { name: /All topics/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /terminal/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Chat/ })).toBeTruthy();
  });

  it("keeps the chat mounted but hidden until it is opened, so its history survives closing", async () => {
    view();
    expect(chatDrawer().display).toBe("none");
    await userEvent.click(screen.getByRole("button", { name: /Chat/ }));
    expect(chatDrawer().display).toBe("block");
    await userEvent.click(screen.getByRole("button", { name: "✕ Close" }));
    expect(chatDrawer().display).toBe("none");
    expect(screen.getByTestId("chat")).toBeTruthy();
  });

  it("gives the chat what the student sees, and its own history for each step", () => {
    view({ codeBuffer: "x = 1" });
    const chat = screen.getByTestId("chat");
    expect(chat.textContent).toBe("what is on screen");
    expect(chat.getAttribute("data-scope")).toBe("b1:0");
    expect(chat.getAttribute("data-code")).toBe("x = 1");
  });

  it("starts the chat over for another step", () => {
    const { rerender } = view();
    const first = screen.getByTestId("chat");
    rerender(<LessonChrome userSlug="ann" topicId="PY-1" language="English" allProgress={[]} screenContent="x" chatScope="b1:1" />);
    expect(screen.getByTestId("chat")).not.toBe(first);
  });

  it("opens the list of all topics and closes it", async () => {
    view();
    expect(screen.queryByTestId("tree")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /All topics/ }));
    expect(screen.getByTestId("tree").textContent).toBe("1 topics");
    await userEvent.click(screen.getByRole("button", { name: "✕ Close" }));
    expect(screen.queryByTestId("tree")).toBeNull();
  });

  it("shows a spinner in the topic list until the progress has loaded", async () => {
    view({ allProgress: [] });
    await userEvent.click(screen.getByRole("button", { name: /All topics/ }));
    expect(screen.queryByTestId("tree")).toBeNull();
    expect(screen.getByText("Loading...")).toBeTruthy();
  });

  it("opens the terminal and remembers that it is open", async () => {
    view();
    expect(screen.queryByTestId("terminal")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /terminal/ }));
    expect(screen.getByTestId("terminal")).toBeTruthy();
    expect(localStorage.getItem("python-teacher:terminalOpen")).toBe("1");
    await userEvent.click(screen.getAllByRole("button", { name: "✕ Close" })[0]);
    expect(screen.queryByTestId("terminal")).toBeNull();
    expect(localStorage.getItem("python-teacher:terminalOpen")).toBe("0");
  });

  it("opens the terminal again after a reload when it was left open", async () => {
    localStorage.setItem("python-teacher:terminalOpen", "1");
    view();
    expect(await screen.findByTestId("terminal")).toBeTruthy();
  });

  it("works when the browser refuses to store anything", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    view();
    await userEvent.click(screen.getByRole("button", { name: /terminal/ }));
    expect(screen.getByTestId("terminal")).toBeTruthy();
    vi.restoreAllMocks();
  });

  it("writes the panel titles in the language of the profile", async () => {
    view({ language: "Russian" });
    await userEvent.click(screen.getByRole("button", { name: /Все темы/ }));
    expect(screen.getAllByText("✕ Закрыть").length).toBeGreaterThan(0);
  });
});
