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
  // "Suggest a solution": a helper for the student. It changes nothing in the progress (no coverage, attempts, score or log entry).
  isSuggest: boolean;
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
  // "Suggest a solution" names its kind explicitly. Guessing from facet + no code made it look like a facet explanation:
  // the reply got a generated quiz and exercise appended and the model was given no tools for the wrong reason.
  const isSuggest = !!ctx?.exerciseSuggest;
  // A review names its kind too (`exerciseReview`). Exercises after the facet plan has run out carry NO facet, and guessing
  // from "facet + code" then missed them: such a review got every tool and the shared topic thread, and a "suggest a
  // solution" without a facet looked like a lesson "continue" step: the server appended a generated quiz and exercise to the
  // suggested solution (seen live: 140 s instead of a few seconds).
  const isExerciseReview = !isSuggest && (!!ctx?.exerciseReview || (!!ctx?.codeBuffer && !!facet && !isFreeChat));
  const isFacetExplanation = !!facet && !ctx?.codeBuffer && !isSuggest && !isExerciseReview;
  const isLessonContinue = !facet && !ctx?.codeBuffer && !isFreeChat && !!topicId && !isSuggest && !isExerciseReview;

  // The thread is per user+topic, not per user: one thread for everything piled up context (slower replies, then
  // degenerate ones). A facet request — and its exercise's review and "suggest a solution", which carry the same
  // facet — gets its OWN thread `user:topicId#facet`: facets are prefetched ahead, and in a shared thread a prefetched
  // "explain facet N+1" would land BEFORE facet N's review, which doesn't restate the exercise and would be judged
  // against the wrong one; two runs on one thread also fork its checkpoint. The post-plan phase uses the plain
  // per-topic thread. Free chat gets a per-screen thread via `chatScope` — not `facet`, which would also mark that
  // facet covered; `chatScope` only picks the thread.
  // A review and a "suggest a solution" now restate the exercise themselves, so they need no history — and the history is
  // harmful: in the facet's thread, where the rules ask for a quiz and an exercise after every explanation, a review of a
  // correct solution came back as a whole lesson on the NEXT topic (2 of 3 tries in a live test). Each gets its own short
  // thread, keyed by what is being reviewed so a double click still shares one run.
  const standalone = isExerciseReview || !!ctx?.exerciseSuggest;
  const standaloneKey = standalone
    ? `#${isExerciseReview ? "review" : "suggest"}:${facet ?? ""}:${hashText(`${ctx?.codeBuffer ?? ""}|${ctx?.exerciseSuggest?.feedback ?? ""}`)}`
    : "";
  const threadId =
    `${body.user}:${topicId ?? "general"}` +
    (standalone ? standaloneKey : facet ? `#${facet}` : ctx?.chatScope ? `#chat:${ctx.chatScope}` : "");

  return {
    user: body.user,
    topicId,
    facet,
    isLessonStep: ctx?.isLessonStep === true,
    isPrefetch: ctx?.isPrefetch === true,
    isFreeChat,
    isSuggest,
    isFacetExplanation,
    isExerciseReview,
    isLessonContinue,
    // Every kind of lesson request is toolless: the app does the bookkeeping, the model only writes. Only the free chat keeps
    // the read-only tools (run code, search the docs).
    onlyTools: isFacetExplanation || isSuggest || isExerciseReview || isLessonContinue ? [] : undefined,
    disableThinking: ctx?.disableThinking === true,
    threadId,
    logTag: facet ? `facet: ${facet}` : isFreeChat ? "chat" : (topicId ?? "general"),
  };
}
