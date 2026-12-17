import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { useTempDataDir } from "@/test-support/temp-data";

vi.mock("@/lib/langchain/topic-assessment", () => ({ assessTopic: vi.fn(async () => []) }));
const runner = vi.hoisted(() => ({ runPythonCode: vi.fn() }));
vi.mock("@/lib/python/runner", () => runner);

let restore: () => Promise<void>;
let users: typeof import("./users/route");
let progress: typeof import("./progress/route");
let runPython: typeof import("./run-python/route");
let checkSyntax: typeof import("./check-syntax/route");
let lessonState: typeof import("./lesson-state/route");

beforeAll(async () => {
  const temp = await useTempDataDir();
  restore = temp.restore;
  users = await import("./users/route");
  progress = await import("./progress/route");
  runPython = await import("./run-python/route");
  checkSyntax = await import("./check-syntax/route");
  lessonState = await import("./lesson-state/route");
});

afterAll(async () => {
  await restore();
});

const url = (path: string) => `http://localhost:3000${path}`;
const post = (path: string, body: unknown) =>
  new NextRequest(url(path), {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
const patch = (path: string, body?: unknown) =>
  new NextRequest(url(path), {
    method: "PATCH",
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
const get = (path: string) => new NextRequest(url(path));

describe("/api/users", () => {
  it("creates a profile and derives the identifier from the name, also for a Russian name", async () => {
    const response = await users.POST(post("/api/users", { name: "  Анна Иванова ", language: "Russian" }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ slug: "anna-ivanova", name: "Анна Иванова" });
  });

  it("lists the profiles", async () => {
    await users.POST(post("/api/users", { name: "Bob" }));
    const { users: list } = await (await users.GET()).json();
    expect(list.map((u: { slug: string }) => u.slug)).toEqual(expect.arrayContaining(["anna-ivanova", "bob"]));
  });

  it("refuses the same name twice", async () => {
    await users.POST(post("/api/users", { name: "Carl" }));
    const again = await users.POST(post("/api/users", { name: "carl" }));
    expect(again.status).toBe(400);
    expect((await again.json()).error).toBe("Profile already exists");
  });

  it.each([{}, { name: "" }, { name: "   " }, { name: 5 }])("refuses a missing or empty name %j", async (body) => {
    expect((await users.POST(post("/api/users", body))).status).toBe(400);
  });

  it("refuses a name that leaves nothing for an identifier, and a body that is not JSON", async () => {
    expect((await users.POST(post("/api/users", { name: "???" }))).status).toBe(400);
    expect((await users.POST(post("/api/users", "not json"))).status).toBe(400);
  });

  it("does not let a name reach outside the users folder", async () => {
    const response = await users.POST(post("/api/users", { name: "../../etc/passwd" }));
    if (response.status === 200) expect((await response.json()).slug).toMatch(/^[a-z0-9-]+$/);
  });

  it("remembers the last session, and tells apart a bad parameter from an unknown profile", async () => {
    expect((await users.PATCH(patch("/api/users?user=bob&topic=PY-BASIC-01"))).status).toBe(200);
    expect((await users.PATCH(patch("/api/users"))).status).toBe(400);
    expect((await users.PATCH(patch("/api/users?user=../x"))).status).toBe(400);
    expect((await users.PATCH(patch("/api/users?user=nobody"))).status).toBe(404);
  });
});

describe("/api/progress", () => {
  const ID = "PY-BASIC-01";

  it("refuses a missing or invalid user, and answers 404 for an unknown profile", async () => {
    expect((await progress.GET(get("/api/progress"))).status).toBe(400);
    expect((await progress.GET(get("/api/progress?user=../x"))).status).toBe(400);
    expect((await progress.GET(get("/api/progress?user=nobody"))).status).toBe(404);
  });

  it("returns the progress and the language of a profile", async () => {
    await users.POST(post("/api/users", { name: "Dina", language: "Spanish" }));
    const data = await (await progress.GET(get("/api/progress?user=dina"))).json();
    expect(data.language).toBe("Spanish");
    expect(data.progress.length).toBeGreaterThan(100);
  });

  it("tells which topic comes next", async () => {
    const data = await (await progress.GET(get("/api/progress?user=dina&next=1"))).json();
    expect(data).toEqual({ nextTopicId: ID, currentTopicId: null });
  });

  it("applies updates", async () => {
    const response = await progress.PATCH(
      patch("/api/progress?user=dina", { updates: [{ id: ID, status: "in_progress", attemptsIncrement: 1 }] })
    );
    expect(response.status).toBe(200);
    const row = (await (await progress.GET(get("/api/progress?user=dina"))).json()).progress.find((r: { id: string }) => r.id === ID);
    expect(row).toMatchObject({ status: "in_progress", attempts: 1 });
  });

  it("does not change a completed topic through an update that sets no status", async () => {
    await progress.PATCH(patch("/api/progress?user=dina", { updates: [{ id: ID, status: "completed", attemptsIncrement: 5 }] }));
    const before = (await (await progress.GET(get("/api/progress?user=dina"))).json()).progress.find((r: { id: string }) => r.id === ID);
    await progress.PATCH(patch("/api/progress?user=dina", { updates: [{ id: ID, attemptsIncrement: 10 }] }));
    const after = (await (await progress.GET(get("/api/progress?user=dina"))).json()).progress.find((r: { id: string }) => r.id === ID);
    expect(after.attempts).toBe(before.attempts);
  });

  it("refuses a request without the list of updates", async () => {
    expect((await progress.PATCH(patch("/api/progress?user=dina", {}))).status).toBe(400);
    expect((await progress.PATCH(patch("/api/progress?user=dina", { updates: "x" }))).status).toBe(400);
    expect((await progress.PATCH(patch("/api/progress?user=bad/user", { updates: [] }))).status).toBe(400);
  });
});

describe("/api/run-python", () => {
  it("runs the code and returns the result as it is", async () => {
    runner.runPythonCode.mockResolvedValue({ stdout: "1\n", stderr: "", exitCode: 0, timedOut: false, durationMs: 5 });
    const response = await runPython.POST(post("/api/run-python", { code: "print(1)" }));
    expect(await response.json()).toMatchObject({ stdout: "1\n", exitCode: 0 });
    expect(runner.runPythonCode).toHaveBeenCalledWith("print(1)");
  });

  it("refuses missing, empty and over-long code, and a body that is not JSON", async () => {
    runner.runPythonCode.mockClear();
    for (const body of [{}, { code: "" }, { code: 5 }, { code: "x".repeat(20_001) }, "nope"]) {
      expect((await runPython.POST(post("/api/run-python", body))).status).toBe(400);
    }
    expect(runner.runPythonCode).not.toHaveBeenCalled();
  });

  it("accepts the longest allowed code", async () => {
    runner.runPythonCode.mockResolvedValue({ stdout: "", stderr: "", exitCode: 0, timedOut: false, durationMs: 1 });
    expect((await runPython.POST(post("/api/run-python", { code: "x".repeat(20_000) }))).status).toBe(200);
  });
});

describe("/api/check-syntax", () => {
  it("checks the syntax without running anything", async () => {
    expect(await (await checkSyntax.POST(post("/api/check-syntax", { code: "x = 1" }))).json()).toEqual({ valid: true });
    const bad = await (await checkSyntax.POST(post("/api/check-syntax", { code: "def f(:" }))).json();
    expect(bad.valid).toBe(false);
  });

  it("refuses a missing or over-long code", async () => {
    expect((await checkSyntax.POST(post("/api/check-syntax", {}))).status).toBe(400);
    expect((await checkSyntax.POST(post("/api/check-syntax", { code: "x".repeat(20_001) }))).status).toBe(400);
  });
});

describe("/api/lesson-state", () => {
  const body = { user: "ann", topic: "PY-1", blocks: [{ kind: "theory", markdown: "t" }], blockIndex: 0 };

  it("is empty at first, then returns what was saved, with the plan", async () => {
    expect(await (await lessonState.GET(get("/api/lesson-state?user=ann&topic=PY-1"))).json()).toEqual({ state: null });
    expect((await lessonState.POST(post("/api/lesson-state", { ...body, blockIndex: 1, plan: ["a"], planIndex: 0 }))).status).toBe(200);
    const { state } = await (await lessonState.GET(get("/api/lesson-state?user=ann&topic=PY-1"))).json();
    expect(state).toMatchObject({ blockIndex: 1, plan: ["a"], planIndex: 0 });
  });

  it("refuses bad parameters and bad bodies", async () => {
    expect((await lessonState.GET(get("/api/lesson-state?user=ann"))).status).toBe(400);
    expect((await lessonState.GET(get("/api/lesson-state?user=../x&topic=PY-1"))).status).toBe(400);
    for (const bad of [{}, { ...body, user: "../x" }, { ...body, blocks: "x" }, { ...body, blockIndex: "0" }, { ...body, topic: 5 }]) {
      expect((await lessonState.POST(post("/api/lesson-state", bad))).status).toBe(400);
    }
  });
});
