// Shared client-side helper for POSTing to /api/chat and reading the streamed text response. Used by the
// lesson page, ChatPanel, and ExerciseBlock — all three used to have their own copy of essentially the
// same fetch + reader.read() loop.
//
// Guards against a connection that stalls after being established (e.g. the server process dies without
// a clean TCP close, or a proxy silently drops the connection) — previously reader.read() could simply
// hang forever with no error at all, leaving the UI's loading state stuck permanently (the same class of
// bug already fixed once for InteractiveConsole's fetch start, see docs/DECISIONS.md, just not for an
// already-established stream's read loop). The timeout is reset on every chunk received, not measured
// against total elapsed time — a real reply can legitimately take minutes (tool calls, a cold model load),
// and only long stretches of dead silence should be treated as a stall.
const DEFAULT_INACTIVITY_TIMEOUT_MS = 5 * 60_000;

export interface StreamChatOptions {
  // Called with the accumulated text so far after every chunk — lets callers show live progress
  // (ChatPanel/ExerciseBlock) instead of waiting for the whole reply.
  onChunk?: (accumulated: string) => void;
  // How long to wait with no new data (including the initial connection) before aborting. Defaults to
  // DEFAULT_INACTIVITY_TIMEOUT_MS.
  inactivityTimeoutMs?: number;
  // An external signal that cancels the request (e.g. the caller navigated away and no longer cares about
  // the result) — distinct from the inactivity timeout above, which only fires on dead silence. Callers
  // that fire-and-forget a background request (see the lesson page's within-topic prefetch) use this to
  // free up the connection instead of leaving it running for a reply nothing will ever consume.
  signal?: AbortSignal;
  // Another endpoint that streams plain text; /api/chat by default.
  url?: string;
}

export async function streamChatRequest(body: unknown, options: StreamChatOptions = {}): Promise<string> {
  const timeoutMs = options.inactivityTimeoutMs ?? DEFAULT_INACTIVITY_TIMEOUT_MS;
  const controller = new AbortController();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener("abort", () => controller.abort(), { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const resetTimer = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), timeoutMs);
  };
  resetTimer();

  try {
    let res: Response;
    try {
      res = await fetch(options.url ?? "/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted) throw new Error("The tutor did not respond in time (connection stalled).");
      throw err;
    }

    // A refusal comes as JSON: its text must not be shown as an answer of the tutor.
    if (!res.ok) {
      const refusal = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(refusal?.error ?? `The server answered ${res.status}`);
    }
    if (!res.body) return "";
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let acc = "";
    while (true) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (err) {
        if (controller.signal.aborted) throw new Error("The tutor did not respond in time (connection stalled).");
        throw err;
      }
      if (chunk.done) break;
      resetTimer();
      acc += decoder.decode(chunk.value, { stream: true });
      options.onChunk?.(acc);
    }
    return acc;
  } finally {
    clearTimeout(timer);
  }
}
