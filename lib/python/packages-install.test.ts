import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ spawn: vi.fn() }));
vi.mock("node:child_process", () => ({ spawn: deps.spawn }));

import { describeNotice, ensureDependencies, installPackage } from "./packages";

type Fake = EventEmitter & { stdout: EventEmitter; stderr: EventEmitter; kill: ReturnType<typeof vi.fn> };
function fakeChild(): Fake {
  const child = new EventEmitter() as Fake;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = vi.fn();
  return child;
}

// Scripts the processes the module starts, in order: [args matcher, what the process does].
function script(...steps: ((child: Fake, args: string[]) => void)[]) {
  deps.spawn.mockImplementation((_bin: string, args: string[]) => {
    const child = fakeChild();
    const step = steps.shift();
    queueMicrotask(() => step?.(child, args));
    return child;
  });
}

beforeEach(() => deps.spawn.mockReset());

describe("installPackage", () => {
  it("is ok when pip ends with code 0, and returns what it printed", async () => {
    script((c) => {
      c.stdout.emit("data", Buffer.from("Collecting numpy\n"));
      c.stderr.emit("data", Buffer.from("warning\n"));
      c.emit("close", 0);
    });
    expect(await installPackage("numpy")).toEqual({ ok: true, output: "Collecting numpy\nwarning\n" });
    expect(deps.spawn.mock.calls[0][1]).toEqual(["-m", "pip", "install", "numpy"]);
  });

  it("is not ok when pip fails, or cannot be started", async () => {
    script(
      (c) => c.emit("close", 1),
      (c) => c.emit("error", new Error("ENOENT"))
    );
    expect((await installPackage("x")).ok).toBe(false);
    expect(await installPackage("x")).toEqual({ ok: false, output: "Failed to launch pip: ENOENT" });
  });

  it("stops waiting after five minutes and says so", async () => {
    vi.useFakeTimers();
    try {
      let child!: Fake;
      script((c) => {
        child = c;
      });
      const result = installPackage("torch");
      await vi.advanceTimersByTimeAsync(5 * 60_000 + 1);
      expect(child.kill).toHaveBeenCalledWith("SIGKILL");
      child.emit("close", null);
      expect(await result).toEqual({ ok: false, output: "\n[Install timed out]" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ensureDependencies", () => {
  const missing =
    (...names: string[]) =>
    (c: Fake) => {
      c.stdout.emit("data", Buffer.from(names.map((n) => `${n}\n`).join("")));
      c.emit("close", 0);
    };

  it("checks nothing when the code imports nothing", async () => {
    expect(await ensureDependencies("print(1)")).toEqual([]);
    expect(deps.spawn).not.toHaveBeenCalled();
  });

  it("reports nothing when everything is installed, or when the check itself cannot run", async () => {
    script(missing());
    expect(await ensureDependencies("import os")).toEqual([]);
    script((c) => c.emit("error", new Error("no python")));
    expect(await ensureDependencies("import os")).toEqual([]);
  });

  it("installs the packages of the list that are missing, and reports the others without installing them", async () => {
    script(missing("sklearn", "evilpkg"), (c) => c.emit("close", 0));
    const notices = await ensureDependencies("import sklearn\nimport evilpkg");
    expect(notices).toEqual([
      { kind: "installed", name: "scikit-learn" },
      { kind: "unlisted", name: "evilpkg" },
    ]);
    expect(deps.spawn.mock.calls.map((c) => c[1].at(-1))).toEqual(expect.arrayContaining(["scikit-learn"]));
    expect(deps.spawn.mock.calls.flatMap((c) => c[1])).not.toContain("evilpkg-install");
  });

  it("does not install a name only because it exists on the object prototype", async () => {
    script(missing("constructor"));
    expect(await ensureDependencies("import constructor")).toEqual([{ kind: "unlisted", name: "constructor" }]);
  });

  it("reports a failed install with the last line pip printed", async () => {
    script(missing("numpy"), (c) => {
      c.stderr.emit("data", Buffer.from("line one\nERROR: no matching distribution\n"));
      c.emit("close", 1);
    });
    expect(await ensureDependencies("import numpy")).toEqual([
      { kind: "failed", name: "numpy", detail: "ERROR: no matching distribution" },
    ]);
  });
});

describe("describeNotice", () => {
  it("says what happened, in words for the student", () => {
    expect(describeNotice({ kind: "installed", name: "numpy" })).toContain("installed 'numpy'");
    expect(describeNotice({ kind: "unlisted", name: "x" })).toContain(".venv/bin/pip install x");
    expect(describeNotice({ kind: "failed", name: "x", detail: "boom" })).toBe("📦 could not install 'x': boom");
    expect(describeNotice({ kind: "failed", name: "x" })).toBe("📦 could not install 'x'");
  });
});
