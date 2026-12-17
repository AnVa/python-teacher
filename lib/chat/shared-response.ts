import { logEvent } from "@/lib/logging/activity-log";

// The response for a request that is identical to one already generating (lib/chat/inflight.ts — several quick page
// reloads each resend the same message): it waits for that run's result instead of piling another generation onto the
// single Ollama slot and the same thread checkpoint, then sends the same text.
export function waitingResponse(existing: Promise<string>, threadId: string): Response {
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      try {
        const text = await existing;
        if (text) controller.enqueue(encoder.encode(text));
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Unknown agent error";
        controller.enqueue(encoder.encode(`\n\n[Agent error: ${msg}]`));
      } finally {
        try {
          controller.close();
        } catch {
          // already closed by the client — not a problem
        }
      }
    },
    cancel() {
      logEvent(`POST /api/chat: client disconnected while waiting on a shared in-flight generation (thread=${threadId})`);
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
