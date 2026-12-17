import { describe, expect, it } from "vitest";
import { describeIsolation, isolatedPython, isolationKind, makeRunDir, needsNetwork, sandboxHint } from "./isolation";

describe("isolationKind and describeIsolation", () => {
  it("is one of the known kinds and has a description", () => {
    expect(["seatbelt", "bwrap", "none"]).toContain(isolationKind());
    expect(describeIsolation().length).toBeGreaterThan(10);
  });
});

describe("sandboxHint and needsNetwork", () => {
  it("explains a network failure when the sandbox is on, in the languages of the errors Python gives", () => {
    if (isolationKind() === "none") return;
    for (const stderr of [
      "socket.gaierror: [Errno -3] Temporary failure in name resolution",
      "OSError: [Errno 101] Network is unreachable",
    ]) {
      expect(needsNetwork(stderr)).toBe(true);
      expect(sandboxHint(stderr)).toContain("PYTHON_ALLOW_NETWORK=true");
    }
  });

  it("explains an error about a personal file", () => {
    const hint = sandboxHint("PermissionError: [Errno 1] Operation not permitted: '/Users/ann/data.csv'");
    expect(hint).toContain("personal files");
  });

  it("says nothing about an ordinary error", () => {
    expect(needsNetwork("NameError: name 'x' is not defined")).toBe(false);
    expect(sandboxHint("NameError: name 'x' is not defined")).toBeNull();
  });
});

describe("isolatedPython", () => {
  it("runs the interpreter with the given arguments, with the folder as the working directory", async () => {
    const dir = await makeRunDir();
    const run = isolatedPython(["probe.py"], dir, true);
    if (isolationKind() === "none") {
      expect(run.args).toEqual(["probe.py"]);
    } else {
      expect(run.args).toContain("probe.py");
      expect(run.args.join(" ")).toContain(dir.replace(/^\/private/, ""));
    }
  });

  it("gives the program a clean environment without the app's secrets", async () => {
    if (isolationKind() === "none") return;
    process.env.PT_TEST_SECRET = "do-not-leak";
    const run = isolatedPython(["x.py"], await makeRunDir(), true);
    expect(JSON.stringify(run.env)).not.toContain("do-not-leak");
    delete process.env.PT_TEST_SECRET;
  });
});

describe("makeRunDir", () => {
  it("makes a new folder every time", async () => {
    const a = await makeRunDir();
    const b = await makeRunDir();
    expect(a).not.toBe(b);
  });
});
