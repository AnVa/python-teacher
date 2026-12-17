import type { NextRequest } from "next/server";
import { type ExperimentChatRequest, streamExperimentReply } from "@/lib/experiments/chat";
import { experimentDir } from "@/lib/experiments/store";
import { logEvent } from "@/lib/logging/activity-log";
import { beginChatTurn, endChatTurn } from "@/lib/ollama/priority";

export const maxDuration = 120;

// The chat of the experiments window: streams the reply as plain text. New versions of files are part of the reply; the window saves them.
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as ExperimentChatRequest | null;
  const valid =
    !!body?.message &&
    typeof body.message === "string" &&
    (await experimentDir(String(body.user), String(body.name)).then(
      () => true,
      () => false
    ));
  if (!valid) return Response.json({ error: "Invalid request" }, { status: 400 });

  logEvent(`POST /api/experiments/chat  user=${body.user} experiment=${body.name} message="${body.message}"`);
  const abort = new AbortController();
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      beginChatTurn(); // background generation makes way
      try {
        for await (const piece of streamExperimentReply(body, abort.signal)) controller.enqueue(encoder.encode(piece));
        controller.close();
      } catch (err) {
        if (abort.signal.aborted) return;
        logEvent(`experiment chat failed: ${err instanceof Error ? err.message : String(err)}`, "error");
        controller.error(err);
      } finally {
        endChatTurn();
      }
    },
    cancel: () => abort.abort(),
  });
  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
