// Appended by /api/chat to a background (context.isPrefetch) response that was ABORTED because a real chat
// turn took priority (see lib/ollama/priority.ts). The stream may already contain a partial reply at that
// point; the marker tells the lesson page to discard it and request the step again instead of treating the
// fragment as the finished lesson content. Client-safe (no server imports).
export const PREFETCH_ABORTED_MARKER = "\u0000[prefetch-aborted]";

// Appended by /api/chat when the reply looks cut off mid-structure (see isLikelyTruncatedReply in
// lib/chat/reasoning-salvage.ts — a dangling unclosed code fence or a bare trailing heading with nothing after
// it). The already-streamed bytes can't be un-sent (the client's own reader already accumulated them by
// the time the server-side check runs, after the main streaming loop), so this marker is appended to the
// still-open stream to tell the lesson page the result is broken and must be discarded/retried, instead of
// silently rendering a lesson that stops mid-sentence.
export const TRUNCATED_REPLY_MARKER = "\u0000[truncated-reply]";
