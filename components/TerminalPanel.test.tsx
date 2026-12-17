// @vitest-environment jsdom
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeEventSource } from "@/test-support/fake-event-source";
import TerminalPanel from "./TerminalPanel";

let id = 0;
const send = (message: string, level: "info" | "success" | "error" = "info") =>
  act(() =>
    FakeEventSource.instances[0].onmessage?.({ data: JSON.stringify({ id: ++id, timestamp: "2026-12-01T10:00:00.000Z", level, message }) })
  );

beforeEach(() => {
  FakeEventSource.instances = [];
  id = 0;
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("{}"))
  );
});

describe("TerminalPanel", () => {
  it("waits for activity and listens to the log stream of the server", () => {
    render(<TerminalPanel />);
    expect(screen.getByText("Waiting for activity...")).toBeTruthy();
    expect(FakeEventSource.instances[0].url).toBe("/api/logs/stream");
  });

  it("shows every entry with its time, in the colour of its level", async () => {
    const { container } = render(<TerminalPanel />);
    await send("POST /api/chat ← 200", "success");
    await send("something failed", "error");
    expect(screen.queryByText("Waiting for activity...")).toBeNull();
    const lines = [...container.querySelectorAll("div[style*='pre-wrap']")] as HTMLElement[];
    expect(lines.map((l) => l.textContent)).toEqual([
      expect.stringContaining("POST /api/chat ← 200"),
      expect.stringContaining("something failed"),
    ]);
    expect(lines[0].style.color).toBe("var(--log-success)");
    expect(lines[1].style.color).toBe("var(--log-error)");
  });

  it("does not show the log twice when the connection is made again", async () => {
    const { container } = render(<TerminalPanel />);
    await send("first run");
    act(() => FakeEventSource.instances[0].onopen?.());
    await send("first run");
    expect(container.querySelectorAll("div[style*='pre-wrap']")).toHaveLength(1);
  });

  it("joins the pieces of a streamed reply into one line", async () => {
    const { container } = render(<TerminalPanel />);
    await send("  ✍ [facet: loops] Hel");
    await send("  ✍ [facet: loops] lo wor");
    await send("  ✍ [facet: loops] ld");
    const lines = container.querySelectorAll("div[style*='pre-wrap']");
    expect(lines).toHaveLength(1);
    expect(lines[0].textContent).toContain("✍ [facet: loops] Hello world");
  });

  it("starts a new line for a different stream or another request, and after an ordinary line", async () => {
    const { container } = render(<TerminalPanel />);
    await send("  ✍ [a] one");
    await send("  🧠 [a] thinking");
    await send("  ✍ [b] two");
    await send("plain line");
    await send("  ✍ [b] three");
    expect(container.querySelectorAll("div[style*='pre-wrap']")).toHaveLength(5);
  });

  it("ignores a message it cannot read", async () => {
    render(<TerminalPanel />);
    await act(async () => FakeEventSource.instances[0].onmessage?.({ data: "not json" }));
    expect(screen.getByText("Waiting for activity...")).toBeTruthy();
  });

  it("clears the log when the server says so", async () => {
    render(<TerminalPanel />);
    await send("an entry");
    await act(async () => FakeEventSource.instances[0].emit("clear"));
    expect(screen.getByText("Waiting for activity...")).toBeTruthy();
  });

  it("clears the log with the button, here and on the server", async () => {
    render(<TerminalPanel />);
    await send("an entry");
    await userEvent.click(screen.getByRole("button", { name: /Clear log/ }));
    expect(screen.getByText("Waiting for activity...")).toBeTruthy();
    expect(fetch).toHaveBeenCalledWith("/api/logs/clear", { method: "POST" });
  });

  it("keeps only the last 10000 entries", async () => {
    const { container } = render(<TerminalPanel />);
    for (let i = 0; i < 10_005; i++) {
      FakeEventSource.instances[0].onmessage?.({
        data: JSON.stringify({ id: i, timestamp: "2026-12-01T10:00:00.000Z", level: "info", message: `line ${i}` }),
      });
    }
    await act(async () => {});
    expect(container.querySelectorAll("div[style*='pre-wrap']").length).toBe(10_000);
    expect(container.textContent).not.toContain("line 4 ");
  }, 30_000);

  it("closes the stream when it goes away", () => {
    const { unmount } = render(<TerminalPanel />);
    unmount();
    expect(FakeEventSource.instances[0].closed).toBe(true);
  });
});

describe("TerminalPanel scrolling", () => {
  const HEIGHT = 1000;
  const VIEW = 200;

  // jsdom has no layout: the container gets a fixed content height and a plain, writable scroll position.
  function laidOutLog() {
    const log = screen.getByText("Waiting for activity...").parentElement as HTMLDivElement;
    Object.defineProperty(log, "scrollHeight", { value: HEIGHT, configurable: true });
    Object.defineProperty(log, "clientHeight", { value: VIEW, configurable: true });
    Object.defineProperty(log, "scrollTop", { value: 0, writable: true, configurable: true });
    return log;
  }

  it("follows new lines to the bottom, and once more after layout", async () => {
    vi.useFakeTimers();
    render(<TerminalPanel />);
    const log = laidOutLog();
    await send("one");
    expect(log.scrollTop).toBe(HEIGHT);
    log.scrollTop = 0;
    await act(async () => vi.advanceTimersByTime(20));
    expect(log.scrollTop).toBe(HEIGHT);
    vi.useRealTimers();
  });

  it("stops following when the student scrolls up, and follows again at the bottom", async () => {
    render(<TerminalPanel />);
    const log = laidOutLog();
    await send("one");
    fireEvent.wheel(log);
    log.scrollTop = 0;
    fireEvent.scroll(log);
    await send("two");
    expect(log.scrollTop).toBe(0);
    log.scrollTop = HEIGHT - VIEW;
    fireEvent.scroll(log);
    await send("three");
    expect(log.scrollTop).toBe(HEIGHT);
  });

  it("ignores a scroll the app caused itself, and a student's scroll that ended long ago", async () => {
    vi.useFakeTimers();
    render(<TerminalPanel />);
    const log = laidOutLog();
    await send("one");
    log.scrollTop = 0;
    fireEvent.scroll(log);
    await send("two");
    expect(log.scrollTop).toBe(HEIGHT);
    fireEvent.touchMove(log);
    fireEvent.pointerDown(log);
    await act(async () => vi.advanceTimersByTime(400));
    log.scrollTop = 0;
    fireEvent.scroll(log);
    await send("three");
    expect(log.scrollTop).toBe(HEIGHT);
    vi.useRealTimers();
  });
});
