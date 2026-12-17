import { describe, expect, it } from "vitest";
import { isolationKind } from "./isolation";
import { createSession, getSnapshot, OUTPUT_LIMIT_NOTICE, type SessionEvent, stopSession, subscribe, writeInput } from "./session";

const sandboxed = isolationKind() !== "none";

async function waitForExit(id: string, timeout = 15_000): Promise<NonNullable<ReturnType<typeof getSnapshot>>> {
  const start = Date.now();
  for (;;) {
    const snapshot = getSnapshot(id);
    if (snapshot?.exited) return snapshot;
    if (Date.now() - start > timeout) throw new Error("the session did not end");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe("sessions that do not exist", () => {
  it("have no snapshot, cannot be subscribed to, written to or stopped", () => {
    expect(getSnapshot("nope")).toBeNull();
    expect(subscribe("nope", () => {})).toBeNull();
    expect(writeInput("nope", "x")).toBe(false);
    expect(stopSession("nope")).toBe(false);
  });
});

describe.skipIf(!sandboxed)("interactive sessions in the sandbox", () => {
  it("collect the output and the exit code of a program", async () => {
    const id = await createSession("print('hello')");
    const snapshot = await waitForExit(id);
    expect(snapshot).toMatchObject({ stdout: "hello\n", exited: true, exitCode: 0, timedOut: false });
  });

  it("keep a letter whole when its bytes arrive separately", async () => {
    const id = await createSession(
      "import sys, time\nfor b in (b'\\xd0', b'\\x9f'):\n    sys.stdout.buffer.write(b); sys.stdout.buffer.flush(); time.sleep(0.2)"
    );
    expect((await waitForExit(id)).stdout).toBe("П");
  });

  it("stop when nobody watches them any more, but not while a page still does", async () => {
    const [abandoned, watched] = await Promise.all([1, 2].map(() => createSession("input()")));
    const leave = subscribe(abandoned, () => {});
    const stay = subscribe(watched, () => {});
    subscribe(watched, () => {})?.();
    leave?.();
    expect((await waitForExit(abandoned)).timedOut).toBe(false);
    expect(getSnapshot(watched)?.exited).toBe(false);
    stay?.();
    stopSession(watched);
  }, 12_000);

  it("keep the traceback of a failing program, with a non-zero code", async () => {
    const id = await createSession("print(1/0)");
    const snapshot = await waitForExit(id);
    expect(snapshot.exitCode).not.toBe(0);
    expect(snapshot.stderr).toContain("ZeroDivisionError");
  });

  it("wait for input() and take a line written later, with or without the newline", async () => {
    const id = await createSession("a = input('A? ')\nb = input('B? ')\nprint(a + b)");
    expect(writeInput(id, "x")).toBe(true);
    expect(writeInput(id, "y\n")).toBe(true);
    const snapshot = await waitForExit(id);
    expect(snapshot.stdout).toContain("xy");
  });

  it("tell a subscriber about the output and the exit, and stop telling after it unsubscribes", async () => {
    const id = await createSession("input()\nprint('done')");
    const events: SessionEvent[] = [];
    const unsubscribe = subscribe(id, (e) => events.push(e));
    expect(unsubscribe).not.toBeNull();
    writeInput(id, "go");
    await waitForExit(id);
    expect(events.some((e) => e.type === "stdout" && e.data?.includes("done"))).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: "exit", exitCode: 0, timedOut: false });
    unsubscribe?.();
  });

  it("refuse input and stopping once the program is over", async () => {
    const id = await createSession("print(1)");
    await waitForExit(id);
    expect(writeInput(id, "x")).toBe(false);
    expect(stopSession(id)).toBe(false);
  });

  it("can be stopped while the program waits forever", async () => {
    const id = await createSession("import time\ntime.sleep(60)");
    expect(stopSession(id)).toBe(true);
    const snapshot = await waitForExit(id);
    expect(snapshot.exitCode).not.toBe(0);
  });

  it("stop a program that prints without end, and say why", async () => {
    const id = await createSession("while True:\n    print('x' * 100)");
    const snapshot = await waitForExit(id);
    expect(snapshot.stderr).toContain(OUTPUT_LIMIT_NOTICE);
    expect(snapshot.stdout.length + snapshot.stderr.length).toBeLessThan(21_000);
  });
});
