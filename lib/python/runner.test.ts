import { describe, expect, it, vi } from "vitest";
import { isolationKind } from "./isolation";
import { runPythonCode } from "./runner";

vi.mock("@/lib/logging/activity-log", () => ({ logEvent: vi.fn() }));

// Running code needs the sandbox of the platform (bubblewrap on Linux, seatbelt on macOS); without it the app runs nothing by design.
const sandboxed = isolationKind() !== "none";
const withSandbox = sandboxed ? describe : describe.skip;

describe("runPythonCode without a sandbox", () => {
  it.skipIf(sandboxed)("does not run code at all", async () => {
    const result = await runPythonCode("print(1)");
    expect(result).toMatchObject({ skipped: true, exitCode: null });
    expect(result.stderr).toContain("no sandbox");
  });
});

withSandbox("runPythonCode in the sandbox", () => {
  it("returns what the program printed and exit code 0", async () => {
    const result = await runPythonCode("print('hello')\nprint(2 + 3)");
    expect(result).toMatchObject({ stdout: "hello\n5\n", exitCode: 0, timedOut: false });
  });

  it("returns the traceback and a non-zero exit code of a failing program", async () => {
    const result = await runPythonCode("print(1 / 0)");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("ZeroDivisionError");
  });

  it("feeds the given input to input()", async () => {
    const result = await runPythonCode("name = input('Name: ')\nprint('Hi,', name)", "Ann\n");
    expect(result.stdout).toContain("Hi, Ann");
  });

  it("keeps the files a program writes in its own folder only", async () => {
    const result = await runPythonCode("open('own.txt', 'w').write('x')\nprint(open('own.txt').read())");
    expect(result.stdout).toBe("x\n");
    const outside = await runPythonCode("open('/etc/python-teacher-test', 'w').write('x')");
    expect(outside.exitCode).not.toBe(0);
  });

  it("has no internet and says so instead of failing the lesson", async () => {
    const result = await runPythonCode("import socket\nsocket.create_connection(('example.org', 80), 3)");
    expect(result.exitCode === null || result.exitCode !== 0).toBe(true);
    if (result.skipped) expect(result.stderr).toContain("needs the internet");
  });

  it("does not run a program that opens a window, and checks its syntax instead", async () => {
    const ok = await runPythonCode("import tkinter\nroot = tkinter.Tk()\nroot.mainloop()");
    expect(ok.skipped).toBe(true);
    expect(ok.stderr).toContain("opens a window");
    const broken = await runPythonCode("import tkinter\ndef f(:\n  pass");
    expect(broken.exitCode).toBe(1);
    expect(broken.stderr).toMatch(/SyntaxError/);
  });

  it("stops a program that prints without end", async () => {
    const result = await runPythonCode("while True:\n    print('x' * 1000)");
    expect(result.timedOut).toBe(true);
    expect(result.stdout.length).toBeLessThanOrEqual(20_100);
  }, 30_000);
});
