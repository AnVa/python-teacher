import { describe, expect, it } from "vitest";
import { chatDedupKey, getInFlightChat, registerInFlightChat } from "./inflight";

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("chat-inflight", () => {
  it("builds the key from the thread and the text", () => {
    expect(chatDedupKey("t1", "hi")).toBe("t1\u0000hi");
    expect(chatDedupKey("t1", "hi")).not.toBe(chatDedupKey("t2", "hi"));
  });

  it("lets a duplicate find the running generation, and forgets it when it is done", async () => {
    let finish: (text: string) => void = () => {};
    const running = new Promise<string>((resolve) => {
      finish = resolve;
    });
    registerInFlightChat("k1", running);
    expect(getInFlightChat("k1")).toBe(running);
    finish("done");
    await settle();
    expect(getInFlightChat("k1")).toBeUndefined();
  });

  it("forgets a generation that failed, without an unhandled rejection", async () => {
    const failing = Promise.reject(new Error("boom"));
    registerInFlightChat("k2", failing);
    await settle();
    expect(getInFlightChat("k2")).toBeUndefined();
    await expect(failing).rejects.toThrow("boom");
  });

  it("does not remove a newer generation registered under the same key", async () => {
    let finishOld: (text: string) => void = () => {};
    const old = new Promise<string>((resolve) => {
      finishOld = resolve;
    });
    const newer = new Promise<string>(() => {});
    registerInFlightChat("k3", old);
    registerInFlightChat("k3", newer);
    finishOld("x");
    await settle();
    expect(getInFlightChat("k3")).toBe(newer);
  });

  it("knows nothing about an unknown key", () => {
    expect(getInFlightChat("nope")).toBeUndefined();
  });
});
