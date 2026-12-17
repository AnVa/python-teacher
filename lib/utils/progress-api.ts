import type { ProgressUpdate } from "@/lib/excel";

// Client-side, fire-and-forget progress write (PATCH /api/progress) — used by the quiz/exercise safety nets and
// the lesson page (status flip, coverage of a displayed facet). Failures are ignored on purpose: the server-side
// gates stay the source of truth.
export function patchProgress(userSlug: string, updates: ProgressUpdate[]): void {
  fetch(`/api/progress?user=${encodeURIComponent(userSlug)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ updates }),
  }).catch(() => {});
}

// The same, but waits for the server: used where the next step depends on what was just written (closing a topic).
export async function patchProgressAndWait(userSlug: string, updates: ProgressUpdate[]): Promise<void> {
  try {
    await fetch(`/api/progress?user=${encodeURIComponent(userSlug)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ updates }),
    });
  } catch {
    // the topic simply is not closed this time
  }
}
