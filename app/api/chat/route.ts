import type { NextRequest } from "next/server";
import { chatDedupKey, getInFlightChat, registerInFlightChat } from "@/lib/chat/inflight";
import { prepareChatBody } from "@/lib/chat/prepare";
import { classifyRequest } from "@/lib/chat/request";
import { waitingResponse } from "@/lib/chat/shared-response";
import { ChatTurn } from "@/lib/chat/turn";
import type { ChatRequestBody } from "@/lib/chat/types";
import { buildUserContent } from "@/lib/chat/user-content";
import { readProgress, userSlugValid } from "@/lib/excel";
import { capThread, createTutorAgent, rememberThread, resetThread } from "@/lib/langchain/agent";
import { logEvent } from "@/lib/logging/activity-log";

export const maxDuration = 120;

// The tutor's endpoint: streams the agent's reply as plain text. The steps live in lib/chat/ — preparing the request (prepare.ts),
// classifying it (request.ts), the message the model sees (user-content.ts), and the generation itself with its lifecycle (turn.ts).
// This file is the HTTP side: validating, sharing a run with an identical request, and wiring the stream.
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as ChatRequestBody | null;
  const prepared = await prepareChatBody(body);
  if (!body?.user || !userSlugValid(body.user) || !body.message) {
    logEvent(`POST /api/chat → 400 Invalid request`, "error");
    return new Response(JSON.stringify({ error: "Invalid request" }), { status: 400 });
  }
  // Logged in full: the distinguishing part of a facet request (which facet, which topic) is at the end.
  logEvent(`POST /api/chat  user=${body.user} topic=${body.context?.topicId ?? "—"} message="${body.message.replace(/\s+/g, " ").trim()}"`);

  const request = classifyRequest(body);
  const { user, topicId, threadId } = request;
  // A completed topic that is opened again is only revised: nothing the student does there is recorded (not the coverage, not the
  // outcome of an exercise, not the session log) and its lesson state is not overwritten.
  const frozen = !!topicId && (await readProgress(user).catch(() => [])).some((r) => r.id === topicId && r.status === "completed");

  const agent = await createTutorAgent(user, {
    freeChatMode: request.isFreeChat,
    think: request.disableThinking ? false : undefined,
    onlyTools: request.onlyTools,
  });
  const userContent = await buildUserContent(body, { user, topicId, facet: request.facet, isLessonStep: request.isLessonStep });

  // An identical request (same thread and text) is already generating — several quick page reloads each resend the same message: wait
  // for that run instead of starting another generation.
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
  registerInFlightChat(
    dedupKey,
    new Promise<string>((resolve, reject) => {
      resolveShared = resolve;
      rejectShared = reject;
    })
  );

  const turn = new ChatTurn({ body, request, agent, userContent, ...prepared, frozen, resolveShared, rejectShared });
  const stream = new ReadableStream<Uint8Array>({ start: (controller) => turn.start(controller), cancel: () => turn.cancel() });
  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
