import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/logging/activity-log", () => ({ logEvent: vi.fn() }));

// Real repositories in a temporary folder: "published" is the project on GitHub, "copy" the student's clone, where the server runs.
let root: string;
const at = (dir: string) => path.join(root, dir);
const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd: at(dir),
    stdio: "pipe",
  });
function commit(dir: string, file: string, text: string) {
  fs.writeFileSync(path.join(at(dir), file), text);
  git(dir, "add", ".");
  git(dir, "commit", "-qm", text);
}
const read = (file: string) => fs.readFileSync(path.join(at("copy"), file), "utf-8");

// The state of a fresh server start.
async function start() {
  vi.resetModules();
  (globalThis as { __pythonTeacherState?: unknown }).__pythonTeacherState = undefined;
  return import("./git-update");
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "git-update-"));
  fs.mkdirSync(at("published"));
  git("published", "init", "-q", "-b", "main");
  commit("published", "app.txt", "one");
  git(".", "clone", "-q", "published", "copy");
  vi.spyOn(process, "cwd").mockReturnValue(at("copy"));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

describe("updateStatus", () => {
  it("offers nothing when the copy is up to date", async () => {
    expect(await (await start()).updateStatus()).toBe("none");
  });

  it("offers a newer version", async () => {
    commit("published", "app.txt", "two");
    expect(await (await start()).updateStatus()).toBe("available");
  });

  it("offers nothing to a copy with its own commits", async () => {
    commit("published", "app.txt", "two");
    commit("copy", "mine.txt", "mine");
    expect(await (await start()).updateStatus()).toBe("none");
  });

  it("offers nothing without a reachable repository", async () => {
    fs.rmSync(at("published"), { recursive: true });
    expect(await (await start()).updateStatus()).toBe("none");
  });

  it("checks once per server start", async () => {
    const app = await start();
    expect(await app.updateStatus()).toBe("none");
    commit("published", "app.txt", "two");
    expect(await app.updateStatus()).toBe("none");
  });
});

describe("applyUpdate", () => {
  it("brings the new version and then asks for a restart", async () => {
    commit("published", "app.txt", "two");
    const app = await start();
    await app.updateStatus();
    expect(await Promise.all([app.applyUpdate(), app.applyUpdate()])).toEqual([{ ok: true }, { ok: true }]);
    expect(read("app.txt")).toBe("two");
    expect(await app.updateStatus()).toBe("restart-needed");
  });

  it("keeps files changed by hand and says why it did not update", async () => {
    commit("published", "app.txt", "two");
    fs.writeFileSync(path.join(at("copy"), "app.txt"), "my change");
    const app = await start();
    await app.updateStatus();
    expect(await app.applyUpdate()).toMatchObject({ ok: false, error: expect.stringContaining("app.txt") });
    expect(read("app.txt")).toBe("my change");
    expect(await app.updateStatus()).toBe("available");
  });
});
