// Detects a degenerate repetition loop: the model stuck re-generating the same stretch of text over and
// over, forever (a real observed case, confirmed via the live reasoning log — not caused by the context-
// truncation bug already fixed via OLLAMA_NUM_CTX, see lib/langchain/agent.ts — the model just cycled
// through the identical sentence verbatim, unboundedly, with nothing in the architecture that would ever
// make it stop on its own). AGENT_RECURSION_LIMIT doesn't help here — that bounds graph-level supersteps
// (model call + tool calls), not runaway token generation WITHIN a single model call's own output.
// Checks whether the trailing window of already-accumulated text occurs at least `minOccurrences` times in
// the text as a whole — a plain, cheap substring search (not an LLM judgment call), run periodically
// (every REASONING_FLUSH_CHARS or so, see the call sites) rather than on every token, so the cost stays
// negligible. `windowSize` is deliberately large enough (150 chars) that a short, legitimately-repeated
// phrase ("Итак, я дам exercise" on its own) wouldn't false-positive — it only fires when a SUBSTANTIAL
// chunk of text, not just a few words, is genuinely being echoed back verbatim.
export function occursAtLeast(text: string, window: string, minOccurrences: number): boolean {
  let count = 0;
  let fromIndex = 0;
  for (;;) {
    const found = text.indexOf(window, fromIndex);
    if (found === -1) return false;
    count++;
    if (count >= minOccurrences) return true;
    fromIndex = found + 1;
  }
}

// Two window sizes, not one: a trailing window that isn't aligned to the repeating unit's own boundary can
// miss a genuine tight loop entirely (confirmed by testing this function directly — a 22-char phrase
// repeated 20 times in a row was NOT caught by a 150-char window alone, since that arbitrary 150-char slice
// doesn't recur byte-for-byte at other, differently-aligned offsets even though the text is obviously
// looping). The large window (150 chars, needs 3 occurrences) catches the real observed case — a full
// sentence echoed verbatim; the small window (40 chars, needs 5 occurrences — a higher bar, since a short
// phrase is more likely to legitimately recur in normal prose) catches a tighter micro-loop of just a few
// words repeating rapidly.
// Returns the index where the loop actually STARTED (right before the window's SECOND occurrence) — not
// just a boolean — so the caller can keep the genuine content that came before the loop instead of
// discarding the whole reply. A real observed case this fixes: the loop was detected deep into an otherwise
// complete, good reply (9 real theory sections about "match/case" had already streamed to the client, which
// parsed and used them successfully) — discarding the ENTIRE fullText wiped out coverage tracking for
// content the student had genuinely already received, logging it as a misleading "empty reply" even though
// the student's screen showed 9 real sections. null means no repetition found.
export function findRepetitionCutoff(text: string): number | null {
  for (const [windowSize, minOccurrences] of [
    [150, 3],
    [40, 5],
  ] as const) {
    if (text.length < windowSize * minOccurrences) continue;
    const window = text.slice(-windowSize);
    if (window.trim().length < windowSize * 0.8) continue; // trailing text too short/sparse to judge
    if (!occursAtLeast(text, window, minOccurrences)) continue;
    const first = text.indexOf(window);
    const second = text.indexOf(window, first + 1);
    if (second !== -1) return second;
  }
  return null;
}
