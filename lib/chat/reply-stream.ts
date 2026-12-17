import { lessonBlockFromToolCall } from "@/lib/langchain/tools/lesson-block-tools";
import { logEvent } from "@/lib/logging/activity-log";
import { oneLine } from "@/lib/utils/text";
import { findRepetitionCutoff } from "./repetition";

// One chunk of LangGraph's "messages" stream: the message and metadata we don't use.
interface StreamMessage {
  content?: unknown;
  getType?: () => string;
  tool_calls?: unknown[];
  name?: string;
  additional_kwargs?: { reasoning_content?: unknown };
}
type StreamChunk = [StreamMessage, unknown];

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
interface Reading {
  reply: CollectedReply;
  logTag: string;
  emit: (text: string) => void;
  stopGeneration: () => void;
  // Length of the reasoning at the last repetition check.
  reasoningCheckedAt: number;
  // A tool result has just been seen: the next text starts a new paragraph.
  afterTool: boolean;
}

// Every reasoning delta is logged as it arrives (raw — the Terminal joins consecutive deltas of one request). Returns true when the
// reasoning has fallen into a loop and the generation was stopped.
function readReasoning(message: StreamMessage, r: Reading): boolean {
  const delta = message.additional_kwargs?.reasoning_content;
  if (typeof delta !== "string" || !delta) return false;
  r.reply.fullReasoningText += delta;
  logEvent(`  🧠 [${r.logTag}] ${delta}`);
  // The loop check scans the whole text, so it runs every ~200 new characters, not per token; never inside code.
  const length = r.reply.fullReasoningText.length;
  if (insideCodeFence(r.reply.fullReasoningText) || length - r.reasoningCheckedAt < 200) return false;
  r.reasoningCheckedAt = length;
  // A boolean is enough: real content hasn't started when the loop is in the reasoning, nothing to keep.
  if (findRepetitionCutoff(r.reply.fullReasoningText) === null) return false;
  r.reply.repetitionDetected = true;
  logEvent(
    "POST /api/chat: detected a repetition loop in the model's reasoning — aborting this generation instead of letting it continue indefinitely",
    "error"
  );
  r.stopGeneration();
  return true;
}

function readToolCalls(calls: Array<{ name: string; args: unknown }>, r: Reading): void {
  r.reply.toolCallCount += calls.length;
  for (const call of calls) {
    logEvent(`  → [${r.logTag}] tool: ${call.name}(${JSON.stringify(call.args ?? {})})`);
    // A quiz/exercise "called" as a tool instead of written as a fence: put the block into the reply ourselves.
    const block = lessonBlockFromToolCall(call.name, call.args);
    if (!block) continue;
    r.reply.fullText += block;
    r.emit(block);
    logEvent(`  ✎ [${r.logTag}] ${call.name} tool call converted into a \`\`\`${call.name} block in the reply`, "success");
  }
}

function readToolResult(message: StreamMessage, r: Reading): void {
  r.afterTool = true;
  const content = typeof message.content === "string" ? message.content : JSON.stringify(message.content);
  logEvent(`  ← [${r.logTag}] ${message.name ?? "tool"}: ${oneLine(content)}`);
}

// Returns true when the text has fallen into a loop and the generation was stopped.
function readText(content: string, r: Reading): boolean {
  const { reply } = r;
  // Text written after a tool call starts a new paragraph; streamed as-is it was glued onto the previous sentence.
  if (r.afterTool && reply.fullText && !reply.fullText.endsWith("\n")) {
    reply.fullText += "\n\n";
    r.emit("\n\n");
  }
  r.afterTool = false;
  reply.fullText += content;
  r.emit(content);
  logEvent(`  ✍ [${r.logTag}] ${content}`);

  // Not inside a fenced code block: code legitimately repeats lines (matching cases, indentation), and a real reply was cut to 494
  // chars by exactly this false positive. A genuine text loop is prose.
  const cutoff = insideCodeFence(reply.fullText) ? null : findRepetitionCutoff(reply.fullText);
  if (cutoff === null) return false;
  reply.repetitionDetected = true;
  // Keep the GOOD prefix instead of discarding the reply: a substantial part may already have reached and been used by the client
  // (bytes sent can't be un-sent). This only makes the server's bookkeeping (coverage, logs, the shared promise) match what the
  // student's screen ended up showing.
  reply.fullText = reply.fullText.slice(0, cutoff);
  logEvent(
    `POST /api/chat: detected a repetition loop in the model's reply text — aborting this generation and keeping only the ${reply.fullText.length} good chars before the loop started`,
    "error"
  );
  r.stopGeneration();
  return true;
}

export async function collectReply(
  eventStream: AsyncIterable<unknown>,
  reply: CollectedReply,
  opts: { logTag: string; emit: (text: string) => void; stopGeneration: () => void }
): Promise<void> {
  const r: Reading = { reply, ...opts, reasoningCheckedAt: 0, afterTool: false };
  for await (const chunk of eventStream) {
    const [message] = chunk as StreamChunk;
    const type = typeof message?.getType === "function" ? message.getType() : "unknown";
    if (type === "tool") readToolResult(message, r);
    if (type !== "ai") continue;
    if (readReasoning(message, r)) break;
    if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0)
      readToolCalls(message.tool_calls as Array<{ name: string; args: unknown }>, r);
    const content = typeof message?.content === "string" ? message.content : "";
    if (content && readText(content, r)) break;
  }
}
