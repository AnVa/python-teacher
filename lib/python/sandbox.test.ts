import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ spawn: vi.fn(), execFile: vi.fn(), isolatedPython: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn: deps.spawn, execFile: deps.execFile }));
vi.mock("./isolation", () => ({ isolatedPython: deps.isolatedPython }));

import { MEMORY_LIMIT_NOTICE, PROCESS_LIMIT_NOTICE, spawnSandboxed } from "./sandbox";

const PID = 4242;
let child: EventEmitter & { pid?: number };
let kill: ReturnType<typeof vi.spyOn>;

// What `ps` reports: one "pgid rss" line per process.
const ps = (...lines: string[]) =>
  deps.execFile.mockImplementation((_cmd: string, _args: string[], callback: (err: Error | null, out: string) => void) =>
    callback(null, lines.join("\n"))
  );

beforeEach(() => {
  vi.useFakeTimers();
  child = Object.assign(new EventEmitter(), { pid: PID });
  deps.spawn.mockReset().mockReturnValue(child);
  deps.execFile.mockReset();
  deps.isolatedPython.mockReset().mockReturnValue({ command: "py", args: ["a"], env: { E: "1" } });
  kill = vi.spyOn(process, "kill").mockImplementation(() => true);
});
afterEach(() => {
  vi.useRealTimers();
  kill.mockRestore();
});

const start = () => spawnSandboxed("/tmp/x.py", { cwd: "/tmp", cpuSeconds: 7 });

describe("spawnSandboxed", () => {
  it("starts the script in its own process group, with the CPU limit and the isolation of the platform", () => {
    spawnSandboxed("/tmp/x.py", { cwd: "/tmp", cpuSeconds: 7, unbuffered: true, headless: true });
    const [args, cwd, headless] = deps.isolatedPython.mock.calls[0];
    expect(args.slice(2)).toEqual(["7", "-u", "/tmp/x.py"]);
    expect([cwd, headless]).toEqual(["/tmp", true]);
    expect(deps.spawn).toHaveBeenCalledWith("py", ["a"], { cwd: "/tmp", env: { E: "1" }, detached: true });
    start();
    expect(deps.isolatedPython.mock.calls[1][0]).not.toContain("-u");
  });

  it("stop() kills the whole group, and does not mind that it is already gone", () => {
    const run = start();
    run.stop();
    expect(kill).toHaveBeenCalledWith(-PID, "SIGKILL");
    kill.mockImplementation(() => {
      throw new Error("ESRCH");
    });
    expect(() => run.stop()).not.toThrow();
    child.pid = undefined;
    kill.mockClear();
    run.stop();
    expect(kill).not.toHaveBeenCalled();
  });

  it("stops a program that uses too much memory, and says so", async () => {
    const run = start();
    ps(`${PID} ${2000 * 1024}`, `999 5`);
    await vi.advanceTimersByTimeAsync(300);
    expect(run.limitNotice()).toBe(MEMORY_LIMIT_NOTICE);
    expect(kill).toHaveBeenCalledWith(-PID, "SIGKILL");
  });

  it("stops a program that starts too many processes, and says so", async () => {
    const run = start();
    ps(...Array.from({ length: 17 }, () => `${PID} 10`));
    await vi.advanceTimersByTimeAsync(300);
    expect(run.limitNotice()).toBe(PROCESS_LIMIT_NOTICE);
  });

  it("leaves a program within the limits alone, also when ps fails or prints junk", async () => {
    const run = start();
    ps(`${PID} 1000`, "junk", "");
    await vi.advanceTimersByTimeAsync(300);
    deps.execFile.mockImplementation((_c: string, _a: string[], cb: (err: Error | null, out: string) => void) =>
      cb(new Error("no ps"), "")
    );
    await vi.advanceTimersByTimeAsync(300);
    expect(run.limitNotice()).toBeNull();
    expect(kill).not.toHaveBeenCalled();
  });

  it("stops watching, and reaps what the script left behind, when it ends", async () => {
    const run = start();
    child.emit("close", 0);
    expect(kill).toHaveBeenCalledWith(-PID, "SIGKILL");
    ps(`${PID} ${2000 * 1024}`);
    await vi.advanceTimersByTimeAsync(1000);
    expect(deps.execFile).not.toHaveBeenCalled();
    expect(run.limitNotice()).toBeNull();
  });

  it("stops watching when the program cannot be started", async () => {
    start();
    child.emit("error", new Error("ENOENT"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(deps.execFile).not.toHaveBeenCalled();
  });
});
