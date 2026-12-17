import type { ChatRequestBody } from "./types";

// What kind of request this is, and what follows from it: which tools the model gets, which conversation thread the
// message lands in, which tag marks its Terminal lines.
export interface ChatRequest {
  user: string;
  topicId: string | undefined;
  facet: string | undefined;
  isLessonStep: boolean;
  isPrefetch: boolean;
  isFreeChat: boolean;
  // A facet EXPLANATION (facet set, no code submitted for review): written without tools.
  isFacetExplanation: boolean;
  // The review of a lesson exercise: it only records progress (with read tools, a model that had just closed the
  // topic went browsing for "the next candidate" and narrated it, looping).
  isExerciseReview: boolean;
  // A lesson "continue" step (no facet, nothing submitted): writes content, nothing else.
  // With every tool, one reply ran its own exercise, and on a closed topic went on to narrate the NEXT topic.
  isLessonContinue: boolean;
  onlyTools: string[] | undefined;
  disableThinking: boolean;
  threadId: string;
  // Marks per-step log lines (reasoning, tool calls) with the request they belong to: several generations can run at
  // once and their lines interleave in the Terminal panel.
  logTag: string;
}

// A short, stable fingerprint of a text (djb2) for thread names.
function hashText(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function classifyRequest(body: ChatRequestBody): ChatRequest {
  const ctx = body.context;
  const topicId = ctx?.topicId;
  const facet = ctx?.facet;
  const isFreeChat = ctx?.isFreeChat === true;
  // A review names its kind (`exerciseReview`). Exercises after the facet plan has run out carry NO facet, and guessing
  // from "facet + code" then missed them: such a review got every tool and the shared topic thread.
  const isExerciseReview = !!ctx?.exerciseReview || (!!ctx?.codeBuffer && !!facet && !isFreeChat);
  const isFacetExplanation = !!facet && !ctx?.codeBuffer && !isExerciseReview;
  const isLessonContinue = !facet && !ctx?.codeBuffer && !isFreeChat && !!topicId && !isExerciseReview;

  // The thread is per user+topic, not per user: one thread for everything piled up context (slower replies, then
  // degenerate ones). A facet request gets its OWN thread `user:topicId#facet`: facets are prefetched ahead, and in a shared thread a prefetched
  // "explain facet N+1" would land BEFORE facet N's review, which doesn't restate the exercise and would be judged
  // against the wrong one; two runs on one thread also fork its checkpoint. The post-plan phase uses the plain
  // per-topic thread. Free chat gets a per-screen thread via `chatScope` — not `facet`, which would also mark that
  // facet covered; `chatScope` only picks the thread.
  // A review restates the exercise itself, so it needs no history — and the history is
  // harmful: in the facet's thread, where the rules ask for a quiz and an exercise after every explanation, a review of a
  // correct solution came back as a whole lesson on the NEXT topic (2 of 3 tries in a live test). It gets its own short
  // thread, keyed by what is being reviewed so a double click still shares one run.
  const reviewKey = isExerciseReview ? `#review:${facet ?? ""}:${hashText(ctx?.codeBuffer ?? "")}` : "";
  const threadId =
    `${body.user}:${topicId ?? "general"}` +
    (isExerciseReview ? reviewKey : facet ? `#${facet}` : ctx?.chatScope ? `#chat:${ctx.chatScope}` : "");

  return {
    user: body.user,
    topicId,
    facet,
    isLessonStep: ctx?.isLessonStep === true,
    isPrefetch: ctx?.isPrefetch === true,
    isFreeChat,
    isFacetExplanation,
    isExerciseReview,
    isLessonContinue,
    // Every kind of lesson request is toolless: the app does the bookkeeping, the model only writes. Only the free chat keeps
    // the read-only tools (run code, search the docs).
    onlyTools: isFacetExplanation || isExerciseReview || isLessonContinue ? [] : undefined,
    disableThinking: ctx?.disableThinking === true,
    threadId,
    logTag: facet ? `facet: ${facet}` : isFreeChat ? "chat" : (topicId ?? "general"),
  };
}
