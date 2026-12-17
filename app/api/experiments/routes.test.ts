import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isolationKind } from "@/lib/python/isolation";
import { useTempDataDir } from "@/test-support/temp-data";

const model = vi.hoisted(() => ({ stream: vi.fn() }));
vi.mock("@/lib/ollama/config", async (original) => ({
  ...(await original<typeof import("@/lib/ollama/config")>()),
  createHelperModel: () => model,
}));

let restore: () => Promise<void>;
let experiments: typeof import("./route");
let files: typeof import("./files/route");
let chat: typeof import("./chat/route");
let start: typeof import("../py-session/start/route");

beforeAll(async () => {
  restore = (await useTempDataDir()).restore;
  await (await import("@/lib/excel")).createUser("ann", "Ann", "Russian");
  experiments = await import("./route");
  files = await import("./files/route");
  chat = await import("./chat/route");
  start = await import("../py-session/start/route");
});
afterAll(() => restore());
beforeEach(() => model.stream.mockReset());

const request = (method: string, body?: object, query = "") =>
  new NextRequest(`http://localhost:3000/api/experiments${query}`, { method, body: body && JSON.stringify(body) });
const E = { user: "ann", name: "calc" };

describe("/api/experiments", () => {
  it("creates, lists and deletes", async () => {
    expect((await experiments.POST(request("POST", E))).status).toBe(200);
    const again = await experiments.POST(request("POST", E));
    expect([again.status, await again.json()]).toEqual([409, { error: "exists" }]);
    expect(await (await experiments.GET(request("GET", undefined, "?user=ann"))).json()).toMatchObject({
      experiments: [{ name: "calc" }],
    });
    expect((await experiments.DELETE(request("DELETE", E))).status).toBe(200);
    expect((await experiments.DELETE(request("DELETE", E))).status).toBe(404);
    expect((await experiments.POST(request("POST", {}))).status).toBe(400);
  });
});

describe("the files, the chat and the run of an experiment", () => {
  beforeAll(() => experiments.POST(request("POST", E)));
  const read = async (path: string) => (await files.GET(request("GET", undefined, `?user=ann&name=calc&path=${path}`))).json();

  it("saves, renames and deletes files", async () => {
    await files.PUT(request("PUT", { ...E, path: "a.py", content: "x = 1" }));
    await files.PATCH(request("PATCH", { ...E, path: "a.py", newPath: "b.py" }));
    expect(await read("b.py")).toEqual({ content: "x = 1" });
    await files.POST(request("POST", { ...E, path: "docs", kind: "folder" }));
    const { entries } = await (await files.GET(request("GET", undefined, "?user=ann&name=calc"))).json();
    expect(entries).toEqual([
      { path: "docs", kind: "folder" },
      { path: "b.py", kind: "file" },
      { path: "main.py", kind: "file" },
    ]);
    await files.DELETE(request("DELETE", { ...E, path: "b.py" }));
    expect(await read("b.py")).toEqual({ error: "not-found" });
  });

  it("gives the model the files, the last run and the conversation, and streams its reply", async () => {
    model.stream.mockResolvedValue(
      (async function* () {
        yield { content: "При" };
        yield { content: "вет" };
      })()
    );
    const response = await chat.POST(
      request("POST", {
        ...E,
        message: "fix it",
        openPath: "main.py",
        history: [{ role: "assistant", content: "```file:main.py\nsecret_old\n```" }],
        lastRun: { path: "main.py", exitCode: 1, stdout: "", stderr: "NameError: y" },
      })
    );
    expect(await response.text()).toBe("Привет");
    const [messages] = model.stream.mock.calls[0];
    expect(messages[0].content).toContain("Russian");
    expect(messages[1].content).toBe("[wrote a new version of main.py]");
    for (const part of ['print("Hello!")', "NameError: y", "fix it"]) expect(messages[2].content).toContain(part);
  });

  it("refuses a chat about nothing or about a missing experiment", async () => {
    expect((await chat.POST(request("POST", E))).status).toBe(400);
    expect((await chat.POST(request("POST", { ...E, name: "none", message: "hi" }))).status).toBe(400);
  });

  it("does not start a script that is not there", async () => {
    expect((await start.POST(request("POST", { experiment: { ...E, path: "none.py" } }))).status).toBe(404);
  });

  it.skipIf(isolationKind() === "none")("runs a script in its folder, with its own modules, and keeps the files it writes", async () => {
    const put = (path: string, content: string) => files.PUT(request("PUT", { ...E, path, content }));
    await put("lib/shapes.py", "def area(a, b):\n    return a * b\n");
    await put("main.py", 'from lib.shapes import area\nprint(area(2, 3))\nopen("out.txt", "w").write("done")\n');
    const response = await start.POST(request("POST", { experiment: { ...E, path: "main.py" } }));
    const { runId, notices, code } = await response.json();
    expect(notices).toEqual([]);
    expect(code).toContain("def area");
    const { getSnapshot } = await import("@/lib/python/session");
    await vi.waitFor(() => expect(getSnapshot(runId)?.exited).toBe(true), { timeout: 15_000, interval: 50 });
    expect(getSnapshot(runId)).toMatchObject({ stdout: "6\n", stderr: "", exitCode: 0 });
    expect(await read("out.txt")).toEqual({ content: "done" });
  });
});
