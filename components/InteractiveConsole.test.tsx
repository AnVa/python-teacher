// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeEventSource } from "@/test-support/fake-event-source";
import InteractiveConsole, { type InteractiveConsoleHandle } from "./InteractiveConsole";

const fetchMock = vi.fn();
const started = (extra: Record<string, unknown> = {}) => ({ json: async () => ({ runId: "r1", ...extra }) });

beforeEach(() => {
  FakeEventSource.instances = [];
  fetchMock.mockReset().mockResolvedValue(started());
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("EventSource", FakeEventSource);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function start(code: string, options?: { inputs?: string[] }, language = "English") {
  const ref = createRef<InteractiveConsoleHandle>();
  render(<InteractiveConsole ref={ref} language={language} />);
  let outcome!: Promise<Awaited<ReturnType<InteractiveConsoleHandle["run"]>>>;
  await act(async () => {
    outcome = (ref.current as InteractiveConsoleHandle).run(code, options);
    await Promise.resolve();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { outcome, source: () => FakeEventSource.instances[0] };
}

describe("InteractiveConsole", () => {
  it("tells where the output will appear before anything ran", () => {
    render(<InteractiveConsole />);
    expect(screen.getByText("Program output will appear here.")).toBeTruthy();
  });

  it("runs a script of an experiment, and lets it ask for input from any of its files", async () => {
    fetchMock.mockResolvedValue(started({ code: "name = input()" }));
    const ref = createRef<InteractiveConsoleHandle>();
    render(<InteractiveConsole ref={ref} fill />);
    const experiment = { user: "ann", name: "calc", path: "main.py" };
    await act(async () => {
      ref.current?.run("", { experiment });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(fetchMock.mock.calls[0][1].body).toBe(JSON.stringify({ experiment }));
    expect(screen.getByRole("textbox")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Stop/ })).toBeNull(); // the window has it
    ref.current?.stop();
    expect(fetchMock).toHaveBeenLastCalledWith("/api/py-session/stop", expect.anything());
  });

  it("starts a run on the server and listens to its stream", async () => {
    const { source } = await start("print(1)");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/py-session/start",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ code: "print(1)" }) })
    );
    expect(source().url).toBe("/api/py-session/stream?runId=r1");
  });

  it("shows the output as it arrives and returns the whole result at the end", async () => {
    const { outcome, source } = await start("print(1)");
    await act(async () => {
      source().send({ type: "stdout", data: "hel" });
      source().send({ type: "stdout", data: "lo\n" });
      source().send({ type: "stderr", data: "warning\n" });
      source().send({ type: "exit", exitCode: 0 });
    });
    expect(await outcome).toEqual({ stdout: "hello\n", stderr: "warning\n", exitCode: 0, timedOut: false });
    expect(screen.getByText(/hello/)).toBeTruthy();
    expect(screen.getByText("warning")).toBeTruthy();
    expect(source().closed).toBe(true);
  });

  it("returns the exit code of a failing program", async () => {
    const { outcome, source } = await start("1/0");
    await act(async () => {
      source().send({ type: "stderr", data: "ZeroDivisionError\n" });
      source().send({ type: "exit", exitCode: 1 });
    });
    expect(await outcome).toMatchObject({ exitCode: 1, stderr: "ZeroDivisionError\n" });
  });

  it("marks a program that ran out of time", async () => {
    const { outcome, source } = await start("while True: pass");
    await act(async () => source().send({ type: "exit", exitCode: null, timedOut: true }));
    const result = await outcome;
    expect(result).toMatchObject({ timedOut: true });
    expect(result.stderr).toContain("Execution time exceeded");
  });

  it("returns the reason when the server did not start the run", async () => {
    fetchMock.mockResolvedValue({ json: async () => ({ error: "Code is too long" }) });
    const { outcome } = await start("x");
    expect(await outcome).toEqual({ stdout: "", stderr: "Code is too long", exitCode: null, timedOut: false });
  });

  it("returns an error when the server cannot be reached", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    const { outcome } = await start("x");
    expect((await outcome).stderr).toContain("Could not run the code: offline");
  });

  it("returns what it has when the connection to the process is lost", async () => {
    const { outcome, source } = await start("print(1)");
    await act(async () => {
      source().send({ type: "stdout", data: "partial" });
      source().onerror?.();
    });
    const result = await outcome;
    expect(result.stdout).toBe("partial");
    expect(result.stderr).toContain("Connection to the process was interrupted");
    expect(result.exitCode).toBeNull();
  });

  it("shows the notices of the server before the output", async () => {
    fetchMock.mockResolvedValue(started({ notices: ["Installed numpy"] }));
    await start("import numpy");
    expect(screen.getByText(/Installed numpy/)).toBeTruthy();
  });

  it("ignores a message it cannot read", async () => {
    const { outcome, source } = await start("print(1)");
    await act(async () => {
      source().onmessage?.({ data: "not json" });
      source().send({ type: "exit", exitCode: 0 });
    });
    expect((await outcome).exitCode).toBe(0);
  });
});

describe("InteractiveConsole: input", () => {
  it("shows an input line for a program that asks for input and sends what is typed", async () => {
    const { source } = await start("name = input()");
    const field = screen.getByPlaceholderText(/./) as HTMLInputElement;
    await userEvent.type(field, "Ann{Enter}");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/py-session/input",
      expect.objectContaining({ body: JSON.stringify({ runId: "r1", text: "Ann" }) })
    );
    expect(screen.getByText(/> Ann/)).toBeTruthy();
    expect(field.value).toBe("");
    await act(async () => source().send({ type: "exit", exitCode: 0 }));
  });

  it("sends nothing for an empty line", async () => {
    await start("input()");
    fetchMock.mockClear();
    await userEvent.type(screen.getByPlaceholderText(/./), "{Enter}");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("has no input line for a program that does not ask for input", async () => {
    await start("print(1)");
    expect(screen.queryByPlaceholderText(/./)).toBeNull();
  });

  it("types the given inputs by itself, one after another", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await start("a = input()\nb = input()", { inputs: ["one", "two"] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    const sent = fetchMock.mock.calls.filter(([url]) => url === "/api/py-session/input").map(([, init]) => JSON.parse(init.body).text);
    expect(sent).toEqual(["one", "two"]);
  });
});

describe("InteractiveConsole: stopping and windows", () => {
  it("offers to stop a program that runs for a long time without asking for input", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { outcome, source } = await start("while True: pass");
    expect(screen.queryByRole("button", { name: /Stop/ })).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    await userEvent.click(screen.getByRole("button", { name: /Stop/ }));
    expect(fetchMock).toHaveBeenCalledWith("/api/py-session/stop", expect.objectContaining({ body: JSON.stringify({ runId: "r1" }) }));
    await act(async () => source().send({ type: "exit", exitCode: -9 }));
    expect((await outcome).exitCode).toBe(-9);
  });

  it("offers to stop a program that waits for input, right away", async () => {
    await start("input()");
    expect(screen.getByRole("button", { name: /Stop/ })).toBeTruthy();
  });

  it("explains that a program with a window runs on the computer, and counts closing it as a normal end", async () => {
    const { outcome, source } = await start("import tkinter\nroot = tkinter.Tk()\nroot.mainloop()");
    expect(screen.getByText(/window/i)).toBeTruthy();
    await act(async () => source().send({ type: "exit", exitCode: null, timedOut: true }));
    expect(await outcome).toMatchObject({ exitCode: 0, timedOut: false });
  });

  it("does not hide a real error in a program with a window", async () => {
    const { outcome, source } = await start("import tkinter\nroot = tkinter.Tk()");
    await act(async () => {
      source().send({ type: "stderr", data: "Traceback (most recent call last):\n" });
      source().send({ type: "exit", exitCode: null, timedOut: true });
    });
    expect((await outcome).timedOut).toBe(true);
  });
});
