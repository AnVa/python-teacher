import fs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ spawnSync: vi.fn() }));
vi.mock("node:child_process", () => ({ spawnSync: deps.spawnSync }));

let venvExists = false;
let stamp: string | null = null;
let written: string | null = null;
const rmSync = vi.fn();

vi.spyOn(fs, "existsSync").mockImplementation(() => venvExists);
vi.spyOn(fs, "readFileSync").mockImplementation(((file: string) => {
  if (String(file).endsWith("lesson-packages.json") && stamp !== null) return stamp;
  throw new Error("ENOENT");
}) as never);
vi.spyOn(fs, "writeFileSync").mockImplementation(((_file: string, data: string) => {
  written = data;
}) as never);
vi.spyOn(fs, "rmSync").mockImplementation(rmSync as never);
vi.spyOn(console, "log").mockImplementation(() => {});
const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

const ok = { status: 0 };
const fail = (extra = {}) => ({ status: 1, ...extra });

async function load() {
  vi.resetModules();
  return (await import("./venv-setup")).ensurePythonVenv;
}
const calls = () => deps.spawnSync.mock.calls.map(([, args]) => (args as string[]).join(" "));

beforeEach(() => {
  deps.spawnSync.mockReset();
  rmSync.mockClear();
  consoleError.mockClear();
  venvExists = false;
  stamp = null;
  written = null;
});

describe("ensurePythonVenv: no venv yet", () => {
  it("creates one with copies of the interpreter and installs all the lesson libraries", async () => {
    deps.spawnSync.mockReturnValue(ok);
    const result = (await load())();
    expect(result.created).toBe(true);
    expect(result.reason).toMatch(/^created \.venv and installed \d+ packages$/);
    expect(calls()[0]).toMatch(/^-m venv --copies .*\.venv$/);
    expect(calls()[1]).toContain("pip install");
    expect(JSON.parse(written ?? "[]")).toContain("numpy");
  });

  it("reports the failure, and goes on without a venv, when it cannot be created", async () => {
    deps.spawnSync.mockReturnValue(fail());
    expect((await load())()).toEqual({ created: false, reason: "venv creation failed: exit code 1" });
    deps.spawnSync.mockReturnValue({ status: null, error: new Error("python3 not found") });
    expect((await load())().reason).toBe("venv creation failed: python3 not found");
  });

  it("installs the packages one by one when all together fail, and names those that cannot be installed", async () => {
    deps.spawnSync.mockImplementation((_bin: string, args: string[]) => {
      if (args.includes("venv")) return ok;
      return args.includes("torch") && args.length === 6 ? fail() : args.length > 6 ? fail() : ok;
    });
    const result = (await load())();
    expect(result).toEqual({ created: true, reason: "venv created, without: torch" });
    expect(written).toBeNull();
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("not installed: torch"));
  });
});

describe("ensurePythonVenv: a venv exists", () => {
  beforeEach(() => {
    venvExists = true;
  });

  it("does nothing when it works and has every library", async () => {
    deps.spawnSync.mockReturnValue(ok);
    const ensure = await load();
    ensure(); // the first run installs and writes the list of what it installed
    stamp = written;
    deps.spawnSync.mockClear();
    expect(ensure()).toEqual({ created: false, reason: "venv already exists and works" });
    expect(deps.spawnSync).toHaveBeenCalledTimes(1); // only the health check
  });

  it("installs the libraries that are new in this version of the app", async () => {
    deps.spawnSync.mockReturnValue(ok);
    stamp = JSON.stringify(["numpy"]);
    expect((await load())()).toEqual({ created: false, reason: "venv updated" });
    expect(calls()[1]).toContain("pip install");
  });

  it("recreates a venv whose interpreter no longer runs", async () => {
    deps.spawnSync.mockReturnValueOnce({ status: 127, stderr: Buffer.from("cannot open shared object file") }).mockReturnValue(ok);
    const result = (await load())();
    expect(rmSync).toHaveBeenCalledWith(expect.stringContaining(".venv"), { recursive: true, force: true });
    expect(result.created).toBe(true);
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("cannot open shared object file"));
  });

  it("names the reason of a broken venv by the launch error, or else by the exit code", async () => {
    deps.spawnSync.mockReturnValueOnce({ status: null, error: new Error("EACCES") }).mockReturnValue(ok);
    await (await load())();
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("EACCES"));
    deps.spawnSync.mockReturnValueOnce({ status: 3, stderr: Buffer.from("") }).mockReturnValue(ok);
    (await load())();
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("exit code 3"));
  });
});
