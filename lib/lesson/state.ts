import type { LessonBlock } from "../lesson-blocks";
import { shared } from "../utils/shared-state";

// The currently generated lesson content (blocks + position), in process memory — survives a page reload
// (F5), not a server restart (that's fine: the conversation with the agent lives in the LangGraph
// MemorySaver anyway, the same persistence class). Fully overwritten whenever a new batch is generated
// (clicking "Next" past the last local block), and updated in place by blockIndex during normal "Next"
// clicks through already-generated blocks.
export interface LessonState {
  blocks: LessonBlock[];
  blockIndex: number;
  updatedAt: string;
  // The facet-by-facet teaching plan for this topic (see lib/langchain/topic-plan.ts) and the index of the
  // NEXT facet to request — absent on older/plain saved states (e.g. a topic generated before this feature,
  // or the old-style "explain the whole topic" fallback). Cached here (same key, same persistence tier as
  // blocks/blockIndex) purely so repeated /api/topic-plan calls within one process lifetime reuse the exact
  // same step titles instead of re-planning on every call.
  plan?: string[];
  planIndex?: number;
}

const store = shared("lesson-state", () => new Map<string, LessonState>());

export function lessonStateKey(user: string, topicId: string): string {
  return `${user}:${topicId}`;
}

export function getLessonState(key: string): LessonState | null {
  return store.get(key) ?? null;
}

// planFields is optional and, when omitted, PRESERVES whatever plan/planIndex was already cached for this
// key — most call sites (the disconnect/error-recovery paths in app/api/chat/route.ts) only know about
// blocks/blockIndex and must not accidentally wipe an already-computed plan just by saving a new batch of
// blocks for the same topic.
export function saveLessonState(
  key: string,
  blocks: LessonBlock[],
  blockIndex: number,
  planFields?: { plan: string[]; planIndex: number }
): void {
  const existing = store.get(key);
  store.set(key, {
    blocks,
    blockIndex,
    updatedAt: new Date().toISOString(),
    plan: planFields?.plan ?? existing?.plan,
    planIndex: planFields?.planIndex ?? existing?.planIndex,
  });
}
