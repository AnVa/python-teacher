import type { NextRequest } from "next/server";
import { logEvent } from "@/lib/activity-log";
import { finishReply } from "@/lib/chat/finish-reply";
import { saveReplyToLessonState, trackCoverage } from "@/lib/chat/persist";
import { collectReply, newReply } from "@/lib/chat/reply-stream";
import { classifyRequest } from "@/lib/chat/request";
import { recordReviewOutcome } from "@/lib/chat/review-outcome";
import { waitingResponse } from "@/lib/chat/shared-response";
import type { ChatRequestBody } from "@/lib/chat/types";
import { buildUserContent } from "@/lib/chat/user-content";
import { chatDedupKey, getInFlightChat, registerInFlightChat } from "@/lib/chat-inflight";
import { PREFETCH_ABORTED_MARKER } from "@/lib/chat-markers";
import { hasAspect, readProgress, topicAspects, userSlugValid } from "@/lib/excel";
import { AGENT_RECURSION_LIMIT, capThread, createTutorAgent, OLLAMA_MODEL, rememberThread, resetThread } from "@/lib/langchain/agent";
import { missingRequiredKeywords } from "@/lib/langchain/exercise-facts";
import {
  buildExerciseReviewMessage,
  buildStructuredReviewMessage,
  buildSuggestSolutionMessage,
  REVIEW_SYSTEM_PROMPT,
} from "@/lib/langchain/prompts/exercise";
import { buildLessonMessage } from "@/lib/langchain/prompts/lesson";
import { streamStructuredReview } from "@/lib/langchain/review-stream";
import { beginChatTurn, endChatTurn, isChatActive, registerChatPrefetch, waitForChatIdle } from "@/lib/ollama-priority";

export const maxDuration = 120;

// The tutor's endpoint: streams the agent's reply as plain text. The steps live in lib/chat/ — classifying the request
// (request.ts), the message the model sees (user-content.ts), reading its stream (reply-stream.ts), repairing the
// reply (finish-reply.ts), saving (persist.ts). This file is the lifecycle around them: sharing a run with an
// identical request, yielding to real chat turns, keeping going after a disconnect, and cleaning up.
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as ChatRequestBody | null;
  // Prompts belong to the agent side: a structured exercise-review request gets its text here, before anything else reads it.
  // Facts the app can establish itself about a submitted solution; they go into the review request and into the verdict.
  const reviewMissingKeywords =
    body?.context?.exerciseReview && body.context.codeBuffer
      ? missingRequiredKeywords(body.context.exerciseReview.task, body.context.codeBuffer)
      : [];
  // A review is written as structured data and shown as it is written (lib/langchain/review-stream.ts); the free-text prompt stays as the
  // fallback for when the model's JSON cannot be read.
  const reviewData = body?.context?.exerciseReview ? { ...body.context.exerciseReview, missingKeywords: reviewMissingKeywords } : undefined;
  const fallbackReviewMessage = reviewData ? buildExerciseReviewMessage(reviewData) : "";
  if (reviewData && body) body.message = buildStructuredReviewMessage(reviewData);
  if (body?.context?.lessonRequest) {
    const lr = body.context.lessonRequest;
    // A "continue" request names the parts the student has not mastered yet: the server knows it, the model need not ask.
    if (lr.kind === "continue" && body.user && userSlugValid(body.user) && body.context.topicId) {
      const row = (await readProgress(body.user).catch(() => [])).find((r) => r.id === body.context?.topicId);
      if (row) {
        lr.unconfirmed = topicAspects(row.subtopic, row.facetPlan).filter((a) => !hasAspect(row.confirmedAspects, a));
        lr.troubles = row.difficulties.split("; ").filter(Boolean).slice(-6);
      }
    }
    body.message = buildLessonMessage(lr);
  }
  if (body?.context?.exerciseSuggest) body.message = buildSuggestSolutionMessage(body.context.exerciseSuggest);
  if (!body?.user || !userSlugValid(body.user) || !body.message) {
    logEvent(`POST /api/chat → 400 Invalid request`, "error");
    return new Response(JSON.stringify({ error: "Invalid request" }), { status: 400 });
  }
  // Logged in full: the distinguishing part of a facet request (which facet, which topic) is at the end.
  logEvent(`POST /api/chat  user=${body.user} topic=${body.context?.topicId ?? "—"} message="${body.message.replace(/\s+/g, " ").trim()}"`);

  const request = classifyRequest(body);
  const { user, topicId, isPrefetch, threadId, logTag } = request;
  const message = body.message;
  // A completed topic that is opened again is only revised: nothing the student does there is recorded (not the coverage, not the
  // outcome of an exercise, not the session log) and its lesson state is not overwritten.
  const frozen = !!topicId && (await readProgress(user).catch(() => [])).some((r) => r.id === topicId && r.status === "completed");

  const agent = await createTutorAgent(user, {
    freeChatMode: request.isFreeChat,
    think: request.disableThinking ? false : undefined,
    onlyTools: request.onlyTools,
  });
  const userContent = await buildUserContent(body, {
    user,
    topicId,
    facet: request.facet,
    isLessonStep: request.isLessonStep,
  });

  // An identical request (same thread and text) is already generating — several quick page reloads each resend the
  // same message: wait for that run instead of starting another generation.
  const dedupKey = chatDedupKey(threadId, userContent);
  const existing = getInFlightChat(dedupKey);
  if (existing) {
    logEvent(
      `POST /api/chat: identical request already in flight for thread ${threadId} — waiting for it instead of starting a new generation`
    );
    return waitingResponse(existing, threadId);
  }
  // A lesson step starts from an empty thread (see resetThread); a request that joined a run already in flight returned above.
  if (request.isFacetExplanation) await resetThread(threadId);
  if (request.isLessonContinue) await capThread(threadId, 8);
  await rememberThread(threadId);
  let resolveShared!: (text: string) => void;
  let rejectShared!: (err: unknown) => void;
  const shared = new Promise<string>((resolve, reject) => {
    resolveShared = resolve;
    rejectShared = reject;
  });
  registerInFlightChat(dedupKey, shared);

  const startedAt = Date.now();
  // A real reply to the student takes priority over background generation (lib/ollama-priority.ts): beginChatTurn()
  // aborts any running one. Background requests (isPrefetch) don't take priority; they yield instead (below).
  if (!isPrefetch) beginChatTurn();

  // Declared here, not inside start(): cancel() is a sibling of start() and needs them too.
  let closed = false;
  let clientGone = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      // The client can leave mid-generation (the engine then calls cancel()); writing to a closed controller throws,
      // hence the flags and the try/catch.
      const emit = (text: string) => {
        if (closed || clientGone) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          closed = true;
        }
      };

      // Lets the reading loop really stop the generation (not just stop reading it) once a repetition loop is found —
      // otherwise Ollama keeps burning GPU on a reply nobody will use.
      const repetitionAbort = new AbortController();

      // A background request (the lesson page's facet buffer / "continue" prefetch) waits for any active chat turn
      // before starting and is aborted if one begins while it runs. An aborted run is NOT a finished reply: its text is
      // dropped, the stream ends with PREFETCH_ABORTED_MARKER and the page requests the step again.
      const prefetchAbort = new AbortController();
      let prefetchAborted = false;
      let unregisterPrefetch = () => {};
      const finishAbortedPrefetch = () => {
        logEvent(`POST /api/chat: [${logTag}] background generation interrupted by a chat turn — the lesson page will request it again`);
        emit(PREFETCH_ABORTED_MARKER);
        rejectShared(new Error("prefetch aborted"));
      };

      const collected = newReply(); // outside the try: the catch still needs what had accumulated when an error struck
      try {
        if (isPrefetch) {
          if (isChatActive()) logEvent(`POST /api/chat: [${logTag}] background request waits for the active chat turn to finish`);
          await waitForChatIdle();
          if (clientGone) {
            rejectShared(new Error("client gone before start"));
            return;
          }
          unregisterPrefetch = registerChatPrefetch(prefetchAbort);
          prefetchAbort.signal.addEventListener("abort", () => {
            prefetchAborted = true;
          });
        }
        // A review is generated as structured data and shown as it arrives; only when that fails does the agent write it as text.
        let reviewText: string | null = null;
        if (reviewData) {
          reviewText = await streamStructuredReview(
            [
              { role: "system", content: REVIEW_SYSTEM_PROMPT },
              { role: "user", content: userContent },
            ],
            emit,
            AbortSignal.any([repetitionAbort.signal, prefetchAbort.signal])
          ).catch((err) => {
            logEvent(
              `POST /api/chat: [${logTag}] the structured review failed — ${err instanceof Error ? err.message : String(err)}`,
              "error"
            );
            return null;
          });
          if (reviewText) collected.fullText = reviewText;
        }
        if (!reviewText) {
          const content =
            reviewData && body
              ? await buildUserContent(
                  { ...body, message: fallbackReviewMessage },
                  { user, topicId, facet: request.facet, isLessonStep: request.isLessonStep }
                )
              : userContent;
          const eventStream = await agent.stream(
            { messages: [{ role: "user", content }] },
            {
              configurable: { thread_id: threadId },
              streamMode: "messages",
              recursionLimit: AGENT_RECURSION_LIMIT,
              signal: AbortSignal.any([repetitionAbort.signal, prefetchAbort.signal]),
            }
          );
          await collectReply(eventStream, collected, { logTag, emit, stopGeneration: () => repetitionAbort.abort() });
        }
        if (prefetchAborted) {
          finishAbortedPrefetch();
          return;
        }
        const fullText = await finishReply(collected, request, message, emit);

        // The app decides whether the exercise counts (before the stream closes, so the next progress read sees it).
        if (!frozen) await recordReviewOutcome(request, body, reviewMissingKeywords);

        const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
        // A free chat answer is not teaching: it must not count towards what the lesson has "covered". A suggested solution is not
        // either: clicking "suggest a solution" must not influence the progress in any way.
        if (fullText.trim() && topicId && !request.isFreeChat && !request.isSuggest && !frozen) trackCoverage(request, fullText);

        if (clientGone) {
          logEvent(
            `POST /api/chat ⨯ client disconnected, but generation ran to completion in ${seconds}s (${fullText.length} chars)`,
            fullText.trim() ? "success" : "error"
          );
          if (!frozen) saveReplyToLessonState(request, fullText);
        } else if (fullText.trim().length === 0) {
          // A reply that was written and then discarded as cut off is not an empty reply: say which it was.
          logEvent(
            collected.fullText.trim()
              ? `POST /api/chat ← 200 in ${seconds}s, but the reply (${collected.fullText.length} chars) was discarded: it looked cut off.`
              : `POST /api/chat ← 200 in ${seconds}s, but the model returned an EMPTY reply (tool_calls: ${collected.toolCallCount}). ` +
                  `Often means the agent hit its ReAct step limit without ever producing a final text.`,
            "error"
          );
        } else {
          logEvent(`POST /api/chat ← 200 (${seconds}s, ${fullText.length} chars) reply:\n${fullText}`, "success");
        }
        // A duplicate waiting on this run gets the reply; an empty one isn't worth handing over (it would show the same
        // "[Agent error: …]" a normal empty reply does).
        if (fullText.trim()) resolveShared(fullText);
        else rejectShared(new Error("empty reply"));
      } catch (err) {
        if (prefetchAborted) {
          finishAbortedPrefetch();
          return;
        }
        const msg = err instanceof Error ? err.message : "Unknown agent error";
        logEvent(`POST /api/chat ← 500 ${msg}`, "error");
        // Content already generated is not thrown away because something after it failed (a malformed tool call once
        // aborted the stream after ~1200 good characters): with substantial text it is saved and tracked like a normal
        // completion and the technical error is skipped; only with nothing to show is the raw error shown.
        const partialText = collected.fullText;
        if (partialText.trim().length > 0) {
          if (!request.isFreeChat && !request.isSuggest && !frozen) trackCoverage(request, partialText);
          if (!frozen) saveReplyToLessonState(request, partialText);
          resolveShared(partialText);
        } else {
          emit(
            `\n\n[Agent error: ${msg}. Check that Ollama is running (\`ollama serve\`) and the model is pulled (\`ollama pull ${OLLAMA_MODEL}\`).]`
          );
          rejectShared(err);
        }
      } finally {
        unregisterPrefetch();
        if (!isPrefetch) endChatTurn();
        if (!closed) {
          closed = true;
          try {
            controller.close();
          } catch {
            // already closed by the client — not a problem
          }
        }
      }
    },
    cancel() {
      // The client dropped the connection: nowhere left to write, but the generation runs to completion and, for a
      // lesson step, its result is saved.
      clientGone = true;
      logEvent(`POST /api/chat: client disconnected (thread=${threadId})`);
    },
  });

  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
