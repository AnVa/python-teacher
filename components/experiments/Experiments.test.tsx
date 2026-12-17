// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Experiments from "./Experiments";
import ExperimentsProvider from "./ExperimentsProvider";

// A small server in memory: experiments with their files, and a chat that answers what a test tells it to.
const server = vi.hoisted(() => ({ experiments: new Map<string, Map<string, string>>(), reply: async () => "", asked: "" }));
const runs = vi.hoisted(() => ({ run: vi.fn(), stop: vi.fn() }));

vi.mock("@/components/CodeEditor", () => ({
  default: ({ value, onChange, problem }: { value: string; onChange: (v: string) => void; problem?: { line: number } | null }) => (
    <textarea aria-label="code" data-problem={problem?.line} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));
vi.mock("@/components/InteractiveConsole", async () => {
  const { forwardRef, useImperativeHandle } = await import("react");
  return {
    default: forwardRef((_props, ref) => {
      useImperativeHandle(ref, () => runs);
      return <div data-testid="console" />;
    }),
  };
});
vi.mock("@/lib/chat/stream-chat", () => ({
  streamChatRequest: (body: { message: string }) => {
    server.asked = body.message;
    return server.reply();
  },
}));

const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status });

function fakeFetch(url: string, init: RequestInit = {}) {
  const method = init.method ?? "GET";
  const body = init.body ? JSON.parse(String(init.body)) : {};
  const { pathname, searchParams } = new URL(url, "http://localhost");
  if (pathname === "/api/check-syntax") return json({ valid: true });
  const name = searchParams.get("name") ?? body.name;
  if (pathname === "/api/experiments") {
    if (method === "GET") {
      return json({ experiments: [...server.experiments.keys()].map((n) => ({ name: n, changedAt: "2026-01-02T03:04:05Z" })) });
    }
    if (method === "DELETE") server.experiments.delete(name);
    else if (server.experiments.has(name)) return json({ error: "exists" }, 409);
    else server.experiments.set(name, new Map([["main.py", "print(1)\n"]]));
    return json({ ok: true });
  }
  const files = server.experiments.get(name) as Map<string, string>;
  const path = searchParams.get("path") ?? body.path;
  if (method === "GET" && path === undefined) return json({ entries: [...files.keys()].map((p) => ({ path: p, kind: "file" })) });
  if (method === "GET") return files.has(path) ? json({ content: files.get(path) }) : json({ error: "not-found" }, 404);
  if (method === "PUT") files.set(path, body.content);
  if (method === "POST") files.set(path, "");
  if (method === "DELETE") files.delete(path);
  if (method === "PATCH") {
    files.set(body.newPath, files.get(path) ?? "");
    files.delete(path);
  }
  return json({ ok: true });
}

beforeEach(() => {
  localStorage.clear();
  server.experiments = new Map();
  server.reply = async () => "";
  runs.run.mockReset().mockResolvedValue({ stdout: "1\n", stderr: "", exitCode: 0, timedOut: false });
  runs.stop.mockReset();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => fakeFetch(url, init))
  );
  vi.spyOn(window, "confirm").mockReset().mockReturnValue(true);
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const code = () => screen.getByLabelText("code") as HTMLTextAreaElement;
const file = (path: string) => server.experiments.get("calc")?.get(path);

// A lesson page in the layout it is shown in; another topic is another page.
const Lessons = ({ topic }: { topic: string }) => (
  <ExperimentsProvider>
    <Experiments key={topic} userSlug="ann" language="English" />
  </ExperimentsProvider>
);

async function openDialog() {
  const view = render(<Lessons topic="one" />);
  await userEvent.click(button("🧪 Experiments"));
  return view;
}
async function openWindow(files: Record<string, string> = { "main.py": "print(1)\n" }) {
  server.experiments.set("calc", new Map(Object.entries(files)));
  const view = await openDialog();
  await userEvent.click(await screen.findByRole("button", { name: /^calc/ }));
  await waitFor(() => expect(code().value).toBe(files["main.py"]));
  return view;
}
async function say(text: string) {
  const chat = screen.getByRole("complementary");
  await userEvent.type(within(chat).getByRole("textbox"), `${text}{Enter}`);
}

describe("the dialog", () => {
  it("creates an experiment and opens it", async () => {
    await openDialog();
    await userEvent.type(screen.getByLabelText("New experiment"), "calc{Enter}");
    await waitFor(() => expect(code().value).toBe("print(1)\n"));
    expect(screen.getByRole("dialog", { name: "calc" })).toBeTruthy();
  });

  it("says that the name is taken or not allowed, and stays open", async () => {
    server.experiments.set("calc", new Map());
    await openDialog();
    const input = screen.getByLabelText("New experiment");
    await userEvent.type(input, "calc{Enter}");
    expect((await screen.findByRole("alert")).textContent).toBe("An experiment with this name already exists.");
    await userEvent.clear(input);
    expect(screen.queryByRole("alert")).toBeNull();
    await userEvent.type(input, "a/b{Enter}");
    expect(screen.getByRole("alert").textContent).toContain("Use letters");
  });

  it("deletes a past experiment only after a confirmation", async () => {
    server.experiments.set("calc", new Map());
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    await openDialog();
    await userEvent.click(await screen.findByRole("button", { name: "Delete: calc" }));
    expect(server.experiments.has("calc")).toBe(true);
    await userEvent.click(button("Delete: calc"));
    expect(await screen.findByText("None yet.")).toBeTruthy();
  });

  it("closes with Escape", async () => {
    await openDialog();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the window", () => {
  it("is minimized to the button and restored with what was typed, and can be closed", async () => {
    await openWindow();
    await userEvent.type(code(), "x");
    await userEvent.click(button("Minimize"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.style.overflow).toBe("");
    await userEvent.click(button("🧪 calc"));
    expect(code().value).toBe("print(1)\nx");
    await userEvent.click(button("Close"));
    expect(button("🧪 Experiments")).toBeTruthy();
    expect(runs.stop).toHaveBeenCalled();
    await waitFor(() => expect(file("main.py")).toBe("print(1)\nx"));
  });

  it("survives going to another topic while it is minimized", async () => {
    const { rerender } = await openWindow();
    server.reply = async () => "Because it is.";
    await say("why?");
    await screen.findByText("Because it is.");
    await userEvent.click(button("Minimize"));
    rerender(<Lessons topic="two" />);
    await userEvent.click(button("🧪 calc"));
    expect(screen.getByText("Because it is.")).toBeTruthy();
    expect(runs.stop).not.toHaveBeenCalled();
    // The keys work at once, without a click into the window first.
    await userEvent.keyboard("{Control>}{Enter}{/Control}");
    expect(runs.run).toHaveBeenCalled();
  });

  it("saves before a run, runs the open script and shows what the program left", async () => {
    await openWindow();
    runs.run.mockImplementation(async () => {
      server.experiments.get("calc")?.set("out.txt", "done");
      return { stdout: "", stderr: 'File "/x/calc/main.py", line 2, in <module>\nNameError: x', exitCode: 1, timedOut: false };
    });
    await userEvent.type(code(), "x");
    await userEvent.click(button("▶ Run"));
    expect(file("main.py")).toBe("print(1)\nx");
    expect(runs.run).toHaveBeenCalledWith("", { experiment: { user: "ann", name: "calc", path: "main.py" } });
    expect(await screen.findByRole("button", { name: "out.txt" })).toBeTruthy();
    expect(code().dataset.problem).toBe("2");
    await userEvent.type(code(), "y");
    expect(code().dataset.problem).toBeUndefined();
  });

  it("creates, renames and deletes files", async () => {
    await openWindow();
    await userEvent.click(button("New file"));
    await userEvent.type(screen.getByRole("textbox", { name: "New file" }), "a/b{Enter}");
    expect(screen.getByRole("alert").textContent).toContain("Use letters");
    await userEvent.clear(screen.getByRole("textbox", { name: "New file" }));
    await userEvent.type(screen.getByRole("textbox", { name: "New file" }), "shapes.py{Enter}");
    await waitFor(() => expect(code().value).toBe(""));
    await userEvent.type(code(), "a = 1");
    await userEvent.click(button("Rename: shapes.py"));
    const rename = screen.getByRole("textbox", { name: "Rename" });
    await userEvent.clear(rename);
    await userEvent.type(rename, "forms.py{Enter}");
    await waitFor(() => expect(file("forms.py")).toBe("a = 1"));
    expect(code().value).toBe("a = 1");
    await userEvent.click(await screen.findByRole("button", { name: "Delete: forms.py" }));
    await waitFor(() => expect(file("forms.py")).toBeUndefined());
    expect(screen.getByText("Choose a file on the left or create a new one.")).toBeTruthy();
  });
});

describe("the panes", () => {
  const separator = (name: string) => screen.getByRole("separator", { name });
  const drag = (handle: HTMLElement, to: { clientX: number; clientY: number }) => {
    handle.setPointerCapture = () => {};
    (handle.parentElement as HTMLElement).getBoundingClientRect = () => new DOMRect(0, 0, 1000, 800);
    fireEvent.pointerDown(handle);
    // jsdom has no PointerEvent with coordinates.
    fireEvent(handle, new MouseEvent("pointermove", to));
    fireEvent(handle, new MouseEvent("pointerup"));
  };

  it("are resized by dragging, within limits, and remember it", async () => {
    await openWindow();
    drag(separator("Width of the files"), { clientX: 300, clientY: 0 });
    drag(separator("Width of the chat"), { clientX: 10, clientY: 0 });
    drag(separator("Height of the program output"), { clientX: 0, clientY: 500 });
    const sizes = () => screen.getAllByRole("separator").map((s) => s.getAttribute("aria-valuenow"));
    expect(sizes()).toEqual(["300", "300", "450"]);
    await userEvent.click(button("Close"));
    await userEvent.click(button("🧪 Experiments"));
    await userEvent.click(await screen.findByRole("button", { name: /^calc/ }));
    expect(sizes()).toEqual(["300", "300", "450"]);
  });

  it("are resized with the arrow keys", async () => {
    await openWindow();
    const handle = separator("Width of the chat");
    (handle.parentElement as HTMLElement).getBoundingClientRect = () => new DOMRect(0, 0, 1000, 800);
    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(handle.getAttribute("aria-valuenow")).toBe("404");
  });

  it("can be hidden and shown again, with the conversation kept", async () => {
    await openWindow();
    server.reply = async () => "Because it is.";
    await say("why?");
    await screen.findByText("Because it is.");
    await userEvent.click(button("💬 Chat"));
    await userEvent.click(button("📁 Files"));
    expect(screen.queryByRole("complementary")).toBeNull();
    expect(screen.queryByRole("navigation")).toBeNull();
    await userEvent.click(button("💬 Chat"));
    expect(screen.getByRole("complementary").textContent).toContain("Because it is.");
  });
});

describe("a failed run", () => {
  const fail = (stderr = "NameError: x") => runs.run.mockResolvedValue({ stdout: "", stderr, exitCode: 1, timedOut: false });

  it("offers to explain and to fix the error, and stops offering once the code is changed", async () => {
    await openWindow();
    expect(screen.queryByRole("button", { name: /the error/ })).toBeNull();
    fail();
    await userEvent.click(button("💬 Chat"));
    await userEvent.click(button("▶ Run"));
    server.reply = async () => "It means...";
    await userEvent.click(await screen.findByRole("button", { name: /Explain the error/ }));
    expect(server.asked).toContain("Do not change the code");
    expect(await screen.findByText("It means...")).toBeTruthy();
    expect(screen.getByRole("complementary")).toBeTruthy();
    server.reply = async () => "```file:main.py\nprint(2)\n```";
    await userEvent.click(button(/Fix the error/));
    await waitFor(() => expect(code().value).toBe("print(2)\n"));
    expect(screen.queryByRole("button", { name: /the error/ })).toBeNull();
  });

  it("is not a program that was stopped without an error", async () => {
    await openWindow();
    fail("");
    await userEvent.click(button("▶ Run"));
    await waitFor(() => expect(button("▶ Run")).toBeTruthy());
    expect(screen.queryByRole("button", { name: /the error/ })).toBeNull();
  });
});

describe("the chat", () => {
  const FIX = "Fixed.\n\n```file:main.py\nprint(2)\n```";

  it("changes the code without asking, and undoes it", async () => {
    await openWindow();
    server.reply = async () => FIX;
    await say("fix the error");
    await waitFor(() => expect(code().value).toBe("print(2)\n"));
    expect(file("main.py")).toBe("print(2)\n");
    expect(await screen.findByText(/\+ print\(2\)/)).toBeTruthy();
    expect(window.confirm).not.toHaveBeenCalled();
    await userEvent.click(button(/Undo/));
    await waitFor(() => expect(code().value).toBe("print(1)\n"));
    expect(file("main.py")).toBe("print(1)\n");
  });

  it("does not overwrite what the student typed while the model was writing", async () => {
    await openWindow();
    let finish: (reply: string) => void = () => {};
    server.reply = () => new Promise((resolve) => (finish = resolve));
    await say("fix the error");
    await userEvent.type(code(), "mine");
    await act(async () => finish(FIX));
    expect(await screen.findByText(/you edited this file meanwhile/)).toBeTruthy();
    expect(code().value).toBe("print(1)\nmine");
    await userEvent.click(button("Apply"));
    await waitFor(() => expect(code().value).toBe("print(2)\n"));
  });

  it("asks before an undo that would lose later edits", async () => {
    await openWindow();
    server.reply = async () => FIX;
    await say("fix the error");
    await screen.findByRole("button", { name: /Undo/ });
    await userEvent.type(code(), "later");
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    await userEvent.click(button(/Undo/));
    expect(window.confirm).toHaveBeenCalledOnce();
    expect(code().value).toBe("print(2)\nlater");
  });
});
