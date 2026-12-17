import { PREFETCH_ABORTED_MARKER, TRUNCATED_REPLY_MARKER } from "@/lib/chat/markers";
import { streamChatRequest } from "@/lib/chat/stream-chat";
import type { LessonRequest } from "@/lib/langchain/prompts/lesson";
import type { LessonBlock } from "@/lib/lesson-blocks";

// Disables all background generation (cross-topic warm-up, the generic within-topic "continue" prefetch,
// and the within-topic facet buffer below). On hardware with a single, slow local
// Ollama inference slot, any background generation ties up the only slot for the whole time it runs, and
// even though a real chat/exercise-review turn aborts it (see lib/ollama/priority.ts), the abort can only
// shrink the window of unavailability, not remove it. Trades away "hide latency behind reading time" for
// chat/code-review always being responsive immediately. A NEXT_PUBLIC_ var (not a plain server-side one):
// this is read in a client component, which Next.js only inlines env vars into with that prefix. Set
// NEXT_PUBLIC_PREFETCH_ENABLED=true in .env.local to re-enable (e.g. on faster/cloud-API hardware where the
// single-inference-slot contention doesn't apply).
export const PREFETCH_ENABLED = process.env.NEXT_PUBLIC_PREFETCH_ENABLED === "true";

// Mirrors the cross-topic buffer's BUFFER_SIZE (app/api/prefetch-next/route.ts) one level down: while the
// student reads/works through the current facet, keep this many UPCOMING facets of the SAME topic warmed
// up in the background — see the facet-buffer effect below.
export const WITHIN_TOPIC_BUFFER_SIZE = 2;

// Message-ordering gate for background prefetch: ExerciseBlock's "Check" sends a code-review message into
// the per-topic thread, so a prefetched request must not reach the model before that review does. Checks
// the LAST exercise ANYWHERE in the batch, not just the batch's final block — a batch like
// "quiz, exercise, theory" (a closing recap after the exercise) used to slip past a last-block-only check.
// Satisfied once the student is past that exercise, or on it with Check done (blockReady).
export function exerciseOrderingSatisfied(blocks: LessonBlock[], blockIndex: number, blockReady: boolean): boolean {
  let lastExerciseIdx = -1;
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (blocks[i].kind === "exercise") {
      lastExerciseIdx = i;
      break;
    }
  }
  if (lastExerciseIdx === -1) return true;
  return blockIndex > lastExerciseIdx || (blockIndex === lastExerciseIdx && blockReady);
}

export function streamChat(
  userSlug: string,
  request: LessonRequest,
  topicId: string,
  signal?: AbortSignal,
  facet?: string,
  onChunk?: (accumulated: string) => void
): Promise<string> {
  // isLessonStep tells /api/chat this is a lesson stepper step (not free chat/code review) — if the
  // connection drops early (see docs/DECISIONS.md on "client disconnected"), the server still runs generation to
  // completion and saves the result to lesson-state itself, instead of throwing away the time already
  // spent on the model.
  // facet — set only for a facet-targeted request (see buildFacetMessage) — lets the server mark EXACTLY
  // this facet as covered instead of guessing from the reply text (see markFacetsCovered in lib/excel/
  // and the docs/DECISIONS.md entry on the real data-corruption bug this fixes).
  // A `signal` is passed only by the two background prefetch effects. Those must NOT be isLessonStep: if one
  // is aborted (topic change, unmount), the server would still finish it and save it to lesson-state as the
  // topic's current batch — overwriting what the student actually has on screen with an upcoming facet (or
  // a continuation they never asked for). Only a foreground request the student is waiting on is worth
  // salvaging on disconnect.
  const isLessonStep = !signal;
  return streamChatRequest(
    // The prompt text is built on the server from the descriptor (lib/langchain/prompts/lesson.ts).
    {
      user: userSlug,
      message: "(lesson step)",
      context: { topicId, isLessonStep, isPrefetch: !isLessonStep, facet, lessonRequest: request },
    },
    { signal, onChunk }
  ).then((text) => {
    // A background request the server interrupted for a real chat turn (see lib/ollama/priority.ts) — any
    // partial text before the marker is not a finished reply. Rejected with a recognizable error so the
    // facet buffer requests it again and a consumer falls back to a fresh request.
    if (text.includes(PREFETCH_ABORTED_MARKER)) {
      const err = new Error("background generation was interrupted by a chat turn");
      err.name = PREFETCH_ABORTED_ERROR;
      throw err;
    }
    // The reply was cut off mid-structure (see isLikelyTruncatedReply/TRUNCATED_REPLY_MARKER in
    // app/api/chat/route.ts) — a generic Error is enough here: every consumer of streamChat() already
    // falls back to a fresh request on ANY rejection (applyLessonReply shows loadError; the facet buffer's
    // requestFresh catch and the generic "continue" prefetch's own promise.catch both retry regardless of
    // the specific error), so this doesn't need its own special-cased error name the way PrefetchAborted
    // does (which specifically needs to re-trigger the buffer effect, not just retry once).
    if (text.includes(TRUNCATED_REPLY_MARKER)) {
      throw new Error("the reply was cut off mid-structure (dangling heading or unclosed code fence)");
    }
    return text;
  });
}

export const PREFETCH_ABORTED_ERROR = "PrefetchAborted";

// Verification/repair of a batch before it's shown runs on the server (lib/lesson/verify.ts) — see there for
// why. Best-effort: any failure returns the original blocks unchanged rather than blocking the lesson.
export async function verifyQuizzes(
  blocks: LessonBlock[],
  topicId: string,
  userSlug: string
): Promise<{ blocks: LessonBlock[]; changed: boolean }> {
  try {
    const res = await fetch("/api/verify-blocks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ topicId, user: userSlug, blocks }),
    });
    if (!res.ok) return { blocks, changed: false };
    const data = (await res.json()) as { blocks: LessonBlock[]; changed: boolean };
    return Array.isArray(data.blocks) ? data : { blocks, changed: false };
  } catch {
    return { blocks, changed: false };
  }
}

// Same idea for a finished chat reply / exercise review: returns the markdown with broken ```python examples
// fixed, or the original text on any failure.
export async function verifyMarkdownCode(markdown: string): Promise<string> {
  try {
    const res = await fetch("/api/verify-markdown", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markdown }),
    });
    if (!res.ok) return markdown;
    const data = (await res.json()) as { markdown?: string };
    return typeof data.markdown === "string" ? data.markdown : markdown;
  } catch {
    return markdown;
  }
}
