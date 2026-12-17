import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { useTempDataDir } from "../../test-support/temp-data";

let restore: () => Promise<void>;
let log: typeof import("./activity-log");

beforeAll(async () => {
  ({ restore } = await useTempDataDir());
  log = await import("./activity-log");
});
afterAll(async () => {
  await restore();
});

describe("activity log", () => {
  it("keeps entries in order with growing ids, a time and a level (info by default)", () => {
    log.clearHistory();
    log.logEvent("one");
    log.logEvent("two", "error");
    const [first, second] = log.getHistory();
    expect([first.message, first.level, second.message, second.level]).toEqual(["one", "info", "two", "error"]);
    expect(second.id).toBe(first.id + 1);
    expect(new Date(first.timestamp).toString()).not.toBe("Invalid Date");
  });

  it("tells subscribers about new entries until they unsubscribe", () => {
    const seen: string[] = [];
    const unsubscribe = log.subscribe((entry) => seen.push(entry.message));
    log.logEvent("a");
    unsubscribe();
    log.logEvent("b");
    expect(seen).toEqual(["a"]);
  });

  it("clears the history and tells the subscribers to clear their view", () => {
    const onClear = vi.fn();
    const unsubscribe = log.subscribeClear(onClear);
    log.logEvent("x");
    log.clearHistory();
    expect(log.getHistory()).toEqual([]);
    expect(onClear).toHaveBeenCalledTimes(1);
    unsubscribe();
    log.clearHistory();
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("keeps only the latest 3000 entries in memory", () => {
    log.clearHistory();
    for (let i = 0; i < 3005; i++) log.logEvent(`m${i}`);
    expect(log.getHistory()).toHaveLength(3000);
    expect(log.getHistory()[0].message).toBe("m5");
  });

  it("writes every entry to the log file, which can be emptied", async () => {
    log.logEvent("to the file", "success");
    await vi.waitFor(() => expect(fs.readFileSync(log.LOG_FILE, "utf-8")).toMatch(/ \[success\] to the file\n/));
    log.resetLogFile();
    expect(fs.readFileSync(log.LOG_FILE, "utf-8")).toBe("");
  });
});
