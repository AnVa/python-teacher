import { shared } from "../utils/shared-state";

// The local Ollama process is effectively a single unit of compute for the whole app. /api/chat (the real
// reply the student is waiting for) and /api/prefetch-next (background warm-up of upcoming topics) used
// to fire into it independently and concurrently — both requests competed for the same GPU/CPU and both
// slowed down. Worse: exactly when the student was really waiting for a reply (that "Preparing your
// lesson..." spinner), background prefetch could be mid-flight and stealing part of the capacity — a
// feature meant to REDUCE wait time sometimes made it longer instead (a real case — see docs/DECISIONS.md). Fix:
// a real chat turn always takes priority over prefetch — starting one aborts any current background
// generation (AbortController), and new prefetch steps won't start while at least one real chat is active.
// The same applies to the lesson page's own background requests that go through /api/chat (the facet buffer
// and the "continue" prefetch, marked context.isPrefetch): they register here, get aborted by a real chat
// turn (e.g. a question typed into the chat panel mid-generation), and wait for the chat to finish before
// (re)starting — the lesson page then re-requests the aborted step, see app/lesson/[topicId]/page.tsx.
const state = shared("ollama-priority", () => ({
  activeChatCount: 0,
  currentPrefetchAbort: null as AbortController | null,
  chatPrefetchAborts: new Set<AbortController>(),
  idleWaiters: [] as (() => void)[],
}));

export function beginChatTurn(): void {
  state.activeChatCount++;
  state.currentPrefetchAbort?.abort();
  for (const c of state.chatPrefetchAborts) c.abort();
  state.chatPrefetchAborts.clear();
}

export function endChatTurn(): void {
  state.activeChatCount = Math.max(0, state.activeChatCount - 1);
  if (state.activeChatCount === 0) {
    const waiters = state.idleWaiters;
    state.idleWaiters = [];
    for (const w of waiters) w();
  }
}

// Resolves once no real chat turn is active (immediately if none is).
export function waitForChatIdle(): Promise<void> {
  if (state.activeChatCount === 0) return Promise.resolve();
  return new Promise((resolve) => state.idleWaiters.push(resolve));
}

export function registerChatPrefetch(controller: AbortController): () => void {
  state.chatPrefetchAborts.add(controller);
  return () => state.chatPrefetchAborts.delete(controller);
}

export function isChatActive(): boolean {
  return state.activeChatCount > 0;
}

export function registerPrefetchAbort(controller: AbortController | null): void {
  state.currentPrefetchAbort = controller;
}
