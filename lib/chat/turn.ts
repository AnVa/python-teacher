import { PREFETCH_ABORTED_MARKER } from "@/lib/chat/markers";
import { AGENT_RECURSION_LIMIT, type createTutorAgent, OLLAMA_MODEL } from "@/lib/langchain/agent";
import {
  buildExerciseReviewMessage,
  buildStructuredReviewMessage,
  type ExerciseReviewData,
  REVIEW_SYSTEM_PROMPT,
} from "@/lib/langchain/prompts/exercise";
import { streamStructuredReview } from "@/lib/langchain/review-stream";
import { judgeSolution, type SolutionVerdict } from "@/lib/langchain/review-verdict";
import { logEvent } from "@/lib/logging/activity-log";
import { beginChatTurn, endChatTurn, isChatActive, registerChatPrefetch, waitForChatIdle } from "@/lib/ollama/priority";
import { finishReply } from "./finish-reply";
import { saveReplyToLessonState, trackCoverage } from "./persist";
import { collectReply, newReply } from "./reply-stream";
import type { ChatRequest } from "./request";
import { recordReviewOutcome } from "./review-outcome";
import type { ChatRequestBody } from "./types";
import { buildUserContent } from "./user-content";

type Agent = Awaited<ReturnType<typeof createTutorAgent>>;

// Everything one /api/chat generation needs, decided before the stream starts.
export interface ChatTurnInput {
  body: ChatRequestBody;
  request: ChatRequest;
  agent: Agent;
  // The message the model sees for an ordinary request.
  userContent: string;
  // Set for an exercise review: the data its prompt is written from, and the facts the app established about the code.
  reviewData?: ExerciseReviewData;
  reviewMissingKeywords: string[];
  // A completed topic that is opened again is only revised: nothing the student does there is recorded.
  frozen: boolean;
  // Settles the promise that identical requests wait on.
  resolveShared: (text: string) => void;
  rejectShared: (err: unknown) => void;
}

// One generation of the tutor's reply, streamed to the client: the lifecycle around the steps in lib/chat/ — yielding to real chat
// turns, judging and reviewing an exercise, repairing the reply, recording the outcome, and what to do when the client leaves or
// something fails.
export class ChatTurn {
  private closed = false;
  private clientGone = false;
  private readonly encoder = new TextEncoder();
  private readonly startedAt = Date.now();
  private readonly collected = newReply(); // the error path still needs what had accumulated when something struck
  // Lets the reading loop really stop the generation (not just stop reading it) once a repetition loop is found — otherwise Ollama
  // keeps burning GPU on a reply nobody will use.
  private readonly repetitionAbort = new AbortController();
  // A background request waits for any active chat turn before starting and is aborted if one begins while it runs. An aborted run is
  // NOT a finished reply: its text is dropped, the stream ends with PREFETCH_ABORTED_MARKER and the page requests the step again.
  private readonly prefetchAbort = new AbortController();
  private prefetchAborted = false;
  private unregisterPrefetch = () => {};
  private controller!: ReadableStreamDefaultController<Uint8Array>;

  constructor(private readonly input: ChatTurnInput) {
    // A real reply to the student takes priority over background generation (lib/ollama/priority.ts): beginChatTurn() aborts any
    // running one. Background requests (isPrefetch) don't take priority; they yield instead.
    if (!input.request.isPrefetch) beginChatTurn();
  }

  // The client can leave mid-generation (the engine then calls cancel()); writing to a closed controller throws, hence the flags.
  private emit = (text: string): void => {
    if (this.closed || this.clientGone) return;
    try {
      this.controller.enqueue(this.encoder.encode(text));
    } catch {
      this.closed = true;
    }
  };

  // The client dropped the connection: nowhere left to write, but the generation runs to completion and, for a lesson step, its
  // result is saved.
  cancel(): void {
    this.clientGone = true;
    logEvent(`POST /api/chat: client disconnected (thread=${this.input.request.threadId})`);
  }

  async start(controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> {
    this.controller = controller;
    try {
      if (this.input.request.isPrefetch && !(await this.waitForTurn())) return;
      const verdict = await this.generate();
      if (this.prefetchAborted) return this.finishAbortedPrefetch();
      await this.complete(verdict);
    } catch (err) {
      if (this.prefetchAborted) return this.finishAbortedPrefetch();
      this.recover(err);
    } finally {
      this.close();
    }
  }

  private get signal(): AbortSignal {
    return AbortSignal.any([this.repetitionAbort.signal, this.prefetchAbort.signal]);
  }

  // A background request waits for the active chat turn; false when the client left while it waited.
  private async waitForTurn(): Promise<boolean> {
    const { request, rejectShared } = this.input;
    if (isChatActive()) logEvent(`POST /api/chat: [${request.logTag}] background request waits for the active chat turn to finish`);
    await waitForChatIdle();
    if (this.clientGone) {
      rejectShared(new Error("client gone before start"));
      return false;
    }
    this.unregisterPrefetch = registerChatPrefetch(this.prefetchAbort);
    this.prefetchAbort.signal.addEventListener("abort", () => {
      this.prefetchAborted = true;
    });
    return true;
  }

  private finishAbortedPrefetch(): void {
    logEvent(
      `POST /api/chat: [${this.input.request.logTag}] background generation interrupted by a chat turn — the lesson page will request it again`
    );
    this.emit(PREFETCH_ABORTED_MARKER);
    this.input.rejectShared(new Error("prefetch aborted"));
  }

  // Writes the reply into `collected`. The solution is judged first, so the review cannot contradict what is recorded about it.
  // Returns the verdict (null when there was no review).
  private async generate(): Promise<SolutionVerdict | null> {
    const { body, reviewData, reviewMissingKeywords } = this.input;
    const { codeBuffer, lastRunResult } = body.context ?? {};
    const verdict =
      reviewData && codeBuffer && lastRunResult
        ? await judgeSolution({ task: reviewData.task, code: codeBuffer, run: lastRunResult, missingKeywords: reviewMissingKeywords })
        : null;
    const judged = reviewData && { ...reviewData, unmet: verdict?.unmet ?? [] };
    // A review is generated as structured data and shown as it arrives; only when that fails does the agent write it as text.
    if (judged && (await this.streamReview(judged))) return verdict;
    await this.streamFromAgent(judged);
    return verdict;
  }

  private contentFor(text: string): Promise<string> {
    const { body, request } = this.input;
    return buildUserContent(
      { ...body, message: text },
      { user: request.user, topicId: request.topicId, facet: request.facet, isLessonStep: request.isLessonStep }
    );
  }

  private async streamReview(judged: ExerciseReviewData & { unmet: string[] }): Promise<boolean> {
    const content = judged.unmet.length > 0 ? await this.contentFor(buildStructuredReviewMessage(judged)) : this.input.userContent;
    const text = await streamStructuredReview(
      [
        { role: "system", content: REVIEW_SYSTEM_PROMPT },
        { role: "user", content },
      ],
      this.emit,
      this.signal
    ).catch((err) => {
      logEvent(
        `POST /api/chat: [${this.input.request.logTag}] the structured review failed — ${err instanceof Error ? err.message : String(err)}`,
        "error"
      );
      return null;
    });
    if (!text) return false;
    this.collected.fullText = text;
    return true;
  }

  private async streamFromAgent(judged: (ExerciseReviewData & { unmet: string[] }) | undefined): Promise<void> {
    const { agent, request, userContent } = this.input;
    const content = judged ? await this.contentFor(buildExerciseReviewMessage(judged)) : userContent;
    const eventStream = await agent.stream(
      { messages: [{ role: "user", content }] },
      { configurable: { thread_id: request.threadId }, streamMode: "messages", recursionLimit: AGENT_RECURSION_LIMIT, signal: this.signal }
    );
    await collectReply(eventStream, this.collected, {
      logTag: request.logTag,
      emit: this.emit,
      stopGeneration: () => this.repetitionAbort.abort(),
    });
  }

  // A free chat answer is not teaching: it must not count towards what the lesson has "covered".
  private countsTowardsCoverage(): boolean {
    const { request, frozen } = this.input;
    return !!request.topicId && !request.isFreeChat && !frozen;
  }

  private async complete(verdict: SolutionVerdict | null): Promise<void> {
    const { request, body, frozen, resolveShared, rejectShared } = this.input;
    const fullText = await finishReply(this.collected, request, body.message, this.emit);
    // The app records whether the exercise counts (before the stream closes, so the next progress read sees it).
    if (!frozen) await recordReviewOutcome(request, verdict);
    if (fullText.trim() && this.countsTowardsCoverage()) trackCoverage(request, fullText);
    this.logCompletion(fullText);
    if (this.clientGone && !frozen) saveReplyToLessonState(request, fullText);
    // A duplicate waiting on this run gets the reply; an empty one isn't worth handing over (it would show the same
    // "[Agent error: …]" a normal empty reply does).
    if (fullText.trim()) resolveShared(fullText);
    else rejectShared(new Error("empty reply"));
  }

  private logCompletion(fullText: string): void {
    const seconds = ((Date.now() - this.startedAt) / 1000).toFixed(1);
    if (this.clientGone) {
      logEvent(
        `POST /api/chat ⨯ client disconnected, but generation ran to completion in ${seconds}s (${fullText.length} chars)`,
        fullText.trim() ? "success" : "error"
      );
    } else if (fullText.trim().length > 0) {
      logEvent(`POST /api/chat ← 200 (${seconds}s, ${fullText.length} chars) reply:\n${fullText}`, "success");
    } else if (this.collected.fullText.trim()) {
      // A reply that was written and then discarded as cut off is not an empty reply: say which it was.
      logEvent(
        `POST /api/chat ← 200 in ${seconds}s, but the reply (${this.collected.fullText.length} chars) was discarded: it looked cut off.`,
        "error"
      );
    } else {
      logEvent(
        `POST /api/chat ← 200 in ${seconds}s, but the model returned an EMPTY reply (tool_calls: ${this.collected.toolCallCount}). ` +
          `Often means the agent hit its ReAct step limit without ever producing a final text.`,
        "error"
      );
    }
  }

  // Content already generated is not thrown away because something after it failed (a malformed tool call once aborted the stream
  // after ~1200 good characters): with substantial text it is saved and tracked like a normal completion and the technical error is
  // skipped; only with nothing to show is the raw error shown.
  private recover(err: unknown): void {
    const { request, frozen, resolveShared, rejectShared } = this.input;
    const msg = err instanceof Error ? err.message : "Unknown agent error";
    logEvent(`POST /api/chat ← 500 ${msg}`, "error");
    const partialText = this.collected.fullText;
    if (partialText.trim().length === 0) {
      this.emit(
        `\n\n[Agent error: ${msg}. Check that Ollama is running (\`ollama serve\`) and the model is pulled (\`ollama pull ${OLLAMA_MODEL}\`).]`
      );
      rejectShared(err);
      return;
    }
    if (this.countsTowardsCoverage()) trackCoverage(request, partialText);
    if (!frozen) saveReplyToLessonState(request, partialText);
    resolveShared(partialText);
  }

  private close(): void {
    this.unregisterPrefetch();
    if (!this.input.request.isPrefetch) endChatTurn();
    if (this.closed) return;
    this.closed = true;
    try {
      this.controller.close();
    } catch {
      // already closed by the client — not a problem
    }
  }
}
