import type { TopicProgress } from "@/lib/excel";
import type { LessonRequest } from "@/lib/langchain/prompts/lesson";
import { type LessonBlock, parseLessonBlocks } from "@/lib/lesson-blocks";

// Pieces of the lesson page's logic that do not depend on React state: turning a reply into steps, talking to the lesson endpoints,
// building the request for a facet.

// A saved batch of steps (see /api/lesson-state).
export interface SavedLesson {
  blocks: LessonBlock[];
  blockIndex?: number;
  plan?: string[];
  planIndex?: number;
}

// The steps of a reply. A reply that cannot be parsed into steps is shown as one theory step, as it is.
export function blocksFromReply(text: string): { blocks: LessonBlock[]; parsed: boolean } {
  const parsed = parseLessonBlocks(text);
  if (parsed.length > 0) return { blocks: parsed, parsed: true };
  return {
    blocks: [{ kind: "theory", markdown: text || "The tutor hasn't replied yet. Try opening the chat and asking." }],
    parsed: false,
  };
}

// What the student is told when a request failed. Not every failure is a connection problem: a reply the server discards (cut off
// mid-structure, or empty after tool calls) arrives here too — say what happened instead of always blaming Ollama.
export function replyErrorMessage(message: string): string {
  return /cut off|EMPTY reply/i.test(message)
    ? "The tutor's reply came out incomplete, so it was not shown. Reload the page to try again."
    : "Could not get a reply from the tutor. Check that Ollama is running.";
}

// Saves the batch on the server (a refresh, or the next visit, shows it again). `plan` is omitted without a plan: the server then keeps
// whatever it already cached (saveLessonState's planFields).
export function saveLessonOnServer(
  user: string,
  topic: string,
  blocks: LessonBlock[],
  blockIndex: number,
  plan: string[],
  planIndex: number
): void {
  fetch("/api/lesson-state", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user, topic, blocks, blockIndex, ...(plan.length > 0 ? { plan, planIndex } : {}) }),
  }).catch(() => {});
}

const query = (user: string, topicId: string) => `user=${encodeURIComponent(user)}&topic=${encodeURIComponent(topicId)}`;

// The facet plan (step titles only — no resume position, see /api/topic-plan) and any saved batch, fetched in parallel.
export async function fetchPlanAndSavedLesson(user: string, topicId: string): Promise<{ plan: string[]; saved: SavedLesson | null }> {
  const [planData, stateData] = await Promise.all([
    fetch(`/api/topic-plan?${query(user, topicId)}`)
      .then((r) => r.json())
      .catch(() => ({ plan: [] })),
    fetch(`/api/lesson-state?${query(user, topicId)}`)
      .then((r) => r.json())
      .catch(() => null),
  ]);
  const saved = stateData?.state?.blocks?.length > 0 ? (stateData.state as SavedLesson) : null;
  return { plan: Array.isArray(planData?.plan) ? planData.plan : [], saved };
}

// The topic the student should go to after this one, when this one is completed; null when it is not, or there is no other.
// Deliberately no spinner around it: it's a quick status check, and showing one on every click made even a fully prefetched step look slow.
export async function nextTopicIfCompleted(user: string, topicId: string): Promise<string | null> {
  const progress = (await (await fetch(`/api/progress?user=${encodeURIComponent(user)}`)).json()) as { progress?: TopicProgress[] };
  if (progress.progress?.find((p) => p.id === topicId)?.status !== "completed") return null;
  const next = (await (await fetch(`/api/progress?user=${encodeURIComponent(user)}&next=1`)).json()) as { nextTopicId?: string | null };
  return next.nextTopicId && next.nextTopicId !== topicId ? next.nextTopicId : null;
}

// The request for one facet of the plan.
export function facetRequest(topicName: string, topicId: string, plan: string[], index: number): LessonRequest {
  return { kind: "facet", facet: plan[index], topicName, topicId, earlier: plan.slice(0, index), later: plan.slice(index + 1) };
}
