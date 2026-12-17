import { describe, expect, it } from "vitest";
import { beginChatTurn, endChatTurn, isChatActive, registerChatPrefetch, registerPrefetchAbort, waitForChatIdle } from "./priority";

describe("chat priority over background generation", () => {
  it("is idle at the start and active during a turn", () => {
    expect(isChatActive()).toBe(false);
    beginChatTurn();
    expect(isChatActive()).toBe(true);
    endChatTurn();
    expect(isChatActive()).toBe(false);
  });

  it("aborts the running and the registered background generations when a chat turn begins", () => {
    const running = new AbortController();
    const registered = new AbortController();
    registerPrefetchAbort(running);
    registerChatPrefetch(registered);
    beginChatTurn();
    expect(running.signal.aborted).toBe(true);
    expect(registered.signal.aborted).toBe(true);
    endChatTurn();
    registerPrefetchAbort(null);
  });

  it("lets a background request unregister itself", () => {
    const controller = new AbortController();
    const unregister = registerChatPrefetch(controller);
    unregister();
    beginChatTurn();
    expect(controller.signal.aborted).toBe(false);
    endChatTurn();
  });

  it("makes background work wait until the last chat turn is over", async () => {
    beginChatTurn();
    beginChatTurn();
    let released = false;
    const waiting = waitForChatIdle().then(() => {
      released = true;
    });
    endChatTurn();
    await Promise.resolve();
    expect(released).toBe(false);
    endChatTurn();
    await waiting;
    expect(released).toBe(true);
  });

  it("does not wait when nothing is going on, and never counts below zero", async () => {
    await waitForChatIdle();
    endChatTurn();
    endChatTurn();
    beginChatTurn();
    expect(isChatActive()).toBe(true);
    endChatTurn();
  });
});
