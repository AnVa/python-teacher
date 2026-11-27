import type { NextRequest } from "next/server";
import { getSnapshot, type SessionEvent, subscribe } from "@/lib/python-session";

function encodeEvent(event: SessionEvent | ({ type: "snapshot" } & SessionEvent)): string {
  return `data: ${JSON.stringify(event)}\n\n`;
}

export async function GET(req: NextRequest) {
  const runId = req.nextUrl.searchParams.get("runId");
  if (!runId) {
    return new Response("Missing runId", { status: 400 });
  }

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // A snapshot at connection time (in case the client didn't connect right at the start) + a
      // subscription for further events — no await between them, so there's no race (Node is single-threaded).
      const snapshot = getSnapshot(runId);
      if (!snapshot) {
        controller.enqueue(encoder.encode(encodeEvent({ type: "exit", exitCode: null })));
        controller.close();
        return;
      }
      if (snapshot.stdout) controller.enqueue(encoder.encode(encodeEvent({ type: "stdout", data: snapshot.stdout })));
      if (snapshot.stderr) controller.enqueue(encoder.encode(encodeEvent({ type: "stderr", data: snapshot.stderr })));
      if (snapshot.exited) {
        controller.enqueue(encoder.encode(encodeEvent({ type: "exit", exitCode: snapshot.exitCode, timedOut: snapshot.timedOut })));
        controller.close();
        return;
      }

      unsubscribe = subscribe(runId, (event) => {
        try {
          controller.enqueue(encoder.encode(encodeEvent(event)));
          if (event.type === "exit") controller.close();
        } catch {
          // controller already closed by the client — not a problem
        }
      });
    },
    cancel() {
      unsubscribe?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
