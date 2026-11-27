import { logEvent } from "@/lib/activity-log";
import { lessonBlockFromToolCall } from "@/lib/langchain/tools/lesson-block-tools";
import { oneLine } from "@/lib/utils/text";
import { findRepetitionCutoff } from "./repetition";

// One chunk of LangGraph's "messages" stream: the message and metadata we don't use.
type StreamChunk = [
  {
    content?: unknown;
    getType?: () => string;
    tool_calls?: unknown[];
    name?: string;
    additional_kwargs?: { reasoning_content?: unknown };
  },
  unknown,
];

export interface CollectedReply {
  fullText: string;
  // The model's own thinking (reasoning_content), kept to recognise replies that ended up in the wrong channel.
  fullReasoningText: string;
  toolCallCount: number;
  // The model started repeating itself and was stopped.
  repetitionDetected: boolean;
}

export function newReply(): CollectedReply {
  return { fullText: "", fullReasoningText: "", toolCallCount: 0, repetitionDetected: false };
}

const insideCodeFence = (text: string) => (text.match(/```/g) ?? []).length % 2 === 1;

// Reads the agent's stream to its end into `reply` (created by the caller, so what had accumulated is still there if the
// stream throws midway): forwards the reply text to the client as it arrives (`emit`), logs the model's
// reasoning, tool calls and tool results to the Terminal as they happen, and cuts a repetition loop short.
// The loop always runs to completion even if the client is gone (emit then writes nothing): the generation is already
// paid for, and its result is saved for the student's next visit.
export async function collectReply(
  eventStream: AsyncIterable<unknown>,
  reply: CollectedReply,
  opts: { logTag: string; emit: (text: string) => void; stopGeneration: () => void }
): Promise<void> {
  const { logTag, emit, stopGeneration } = opts;
  let reasoningCheckedAt = 0;
  let afterTool = false;

  for await (const chunk of eventStream) {
    const [message] = chunk as StreamChunk;
    const type = typeof message?.getType === "function" ? message.getType() : "unknown";

    // Every reasoning delta is logged as it arrives (raw — the Terminal joins consecutive deltas of one request).
    if (type === "ai") {
      const reasoningDelta = message.additional_kwargs?.reasoning_content;
      if (typeof reasoningDelta === "string" && reasoningDelta) {
        reply.fullReasoningText += reasoningDelta;
        logEvent(`  🧠 [${logTag}] ${reasoningDelta}`);
        // The loop check scans the whole text, so it runs every ~200 new characters, not per token; never inside code.
        if (!insideCodeFence(reply.fullReasoningText) && reply.fullReasoningText.length - reasoningCheckedAt >= 200) {
          reasoningCheckedAt = reply.fullReasoningText.length;
          // A boolean is enough: real content hasn't started when the loop is in the reasoning, nothing to keep.
          if (findRepetitionCutoff(reply.fullReasoningText) !== null) {
            reply.repetitionDetected = true;
            logEvent(
              "POST /api/chat: detected a repetition loop in the model's reasoning — aborting this generation instead of letting it continue indefinitely",
              "error"
            );
            stopGeneration();
            break;
          }
        }
      }
    }

    if (type === "ai" && Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
      reply.toolCallCount += message.tool_calls.length;
      for (const call of message.tool_calls as Array<{ name: string; args: unknown }>) {
        logEvent(`  → [${logTag}] tool: ${call.name}(${JSON.stringify(call.args ?? {})})`);
        // A quiz/exercise "called" as a tool instead of written as a fence: put the block into the reply ourselves.
        const block = lessonBlockFromToolCall(call.name, call.args);
        if (block) {
          reply.fullText += block;
          emit(block);
          logEvent(`  ✎ [${logTag}] ${call.name} tool call converted into a \`\`\`${call.name} block in the reply`, "success");
        }
      }
    }
    if (type === "tool") {
      afterTool = true;
      const content = typeof message.content === "string" ? message.content : JSON.stringify(message.content);
      logEvent(`  ← [${logTag}] ${message.name ?? "tool"}: ${oneLine(content)}`);
    }

    if (type !== "ai") continue;
    const content = typeof message?.content === "string" ? message.content : "";
    if (!content) continue;

    // Text written after a tool call starts a new paragraph; streamed as-is it was glued onto the previous sentence.
    if (afterTool && reply.fullText && !reply.fullText.endsWith("\n")) {
      reply.fullText += "\n\n";
      emit("\n\n");
    }
    afterTool = false;
    reply.fullText += content;
    emit(content);
    logEvent(`  ✍ [${logTag}] ${content}`);

    // Not inside a fenced code block: code legitimately repeats lines (matching cases, indentation), and a real reply
    // was cut to 494 chars by exactly this false positive. A genuine text loop is prose.
    const cutoff = insideCodeFence(reply.fullText) ? null : findRepetitionCutoff(reply.fullText);
    if (cutoff !== null) {
      reply.repetitionDetected = true;
      // Keep the GOOD prefix instead of discarding the reply: a substantial part may already have reached and been used
      // by the client (bytes sent can't be un-sent). This only makes the server's bookkeeping (coverage, logs, the
      // shared promise) match what the student's screen ended up showing.
      reply.fullText = reply.fullText.slice(0, cutoff);
      logEvent(
        `POST /api/chat: detected a repetition loop in the model's reply text — aborting this generation and keeping only the ${reply.fullText.length} good chars before the loop started`,
        "error"
      );
      stopGeneration();
      break;
    }
  }
}
