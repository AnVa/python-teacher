import { afterEach, describe, expect, it, vi } from "vitest";
import { clientLog } from "../logging/client-log";
import { patchProgress, patchProgressAndWait } from "./progress-api";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("patchProgress", () => {
  it("sends the updates for the user, with the name escaped", async () => {
    const fetchMock = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", fetchMock);
    await patchProgressAndWait("a b", [{ id: "PY-1", attemptsIncrement: 1 }]);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/progress?user=a%20b");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ updates: [{ id: "PY-1", attemptsIncrement: 1 }] });
  });

  it("never throws when the request fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new Error("offline")))
    );
    await expect(patchProgressAndWait("ann", [])).resolves.toBeUndefined();
    expect(() => patchProgress("ann", [])).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

describe("clientLog", () => {
  it("posts the message with its level and never throws", async () => {
    const fetchMock = vi.fn(async () => Promise.reject(new Error("offline")));
    vi.stubGlobal("fetch", fetchMock);
    expect(() => clientLog("hello", "error")).not.toThrow();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/logs/client");
    expect(JSON.parse(init.body as string)).toEqual({ message: "hello", level: "error" });
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
