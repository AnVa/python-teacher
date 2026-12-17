import { getHistory, type LogEntry, subscribe, subscribeClear } from "@/lib/logging/activity-log";

// Server-Sent Events framing: one `data:` line per log entry, blank line ends the event.
function encodeEvent(entry: LogEntry): string {
  return `data: ${JSON.stringify(entry)}\n\n`;
}

// A named event so the client can tell "history was cleared" apart from an ordinary log line.
function encodeClear(): string {
  return `event: clear\ndata: {}\n\n`;
}

// Live feed for the terminal panel: replays the stored history first, then pushes every new entry.
export async function GET() {
  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | null = null;
  let unsubscribeClear: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const entry of getHistory()) {
        controller.enqueue(encoder.encode(encodeEvent(entry)));
      }
      unsubscribe = subscribe((entry) => {
        controller.enqueue(encoder.encode(encodeEvent(entry)));
      });
      unsubscribeClear = subscribeClear(() => {
        controller.enqueue(encoder.encode(encodeClear()));
      });
    },
    // The browser closed the stream: drop both listeners, otherwise they would leak on every reconnect.
    cancel() {
      unsubscribe?.();
      unsubscribeClear?.();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      // no-transform: a proxy must not buffer or compress the stream, or lines would arrive late.
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
