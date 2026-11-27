import { readProgress } from "./progress";
import type { TopicProgress } from "./schema";

// Prioritization of the topics to study next:
// in-progress/needs-review topics first, then new topics whose prerequisites are satisfied, ordered by
// priority. Used for the "resume learning" button on the home screen — without calling the model.
// Candidates used to be sorted by priority alone, and priority is only calibrated within one category —
// that let a topic from, say, "NumPy" jump ahead of unfinished topics in "Basic syntax" just because of a
// smaller absolute number. Real case: PY-STR-01 (strings) was being recommended ahead of unfinished
// "Basic syntax" topics. The rule now is: don't leave the current category while it still has candidates,
// unless a specific category was explicitly requested (options.category).
// The category the student is currently working through. Defined by PROGRESS, not by visiting: the category of
// the most recently COMPLETED topic, so the next step stays in the same section. Using the latest lastReviewedAt
// of any in-focus topic was wrong — merely opening a topic (which sets lastReviewedAt) switched the section, so
// finishing Loops and then opening Django sent the student from Loops to Django. Falls back to the most recently
// touched in-focus topic only when nothing has been completed yet.
export function getCurrentCategory(rows: TopicProgress[], inFocus: TopicProgress[]): string | null {
  const byRecency = (a: TopicProgress, b: TopicProgress) => b.lastReviewedAt.localeCompare(a.lastReviewedAt);
  const completedWithDate = rows.filter((r) => r.status === "completed" && r.lastReviewedAt);
  if (completedWithDate.length > 0) return [...completedWithDate].sort(byRecency)[0].category;
  const focusWithDate = inFocus.filter((r) => r.lastReviewedAt);
  if (focusWithDate.length > 0) return [...focusWithDate].sort(byRecency)[0].category;
  return null;
}

export interface TopicCandidateOptions {
  category?: string;
}

// The candidate topics to study next: the current category first (see getCurrentCategory), then the rest, so the learner is not
// moved between categories without a reason. Sorted.
export function pickTopicCandidates(rows: TopicProgress[], options: TopicCandidateOptions = {}): TopicProgress[] {
  const completedIds = new Set(rows.filter((r) => r.status === "completed").map((r) => r.id));
  let candidates = rows.filter((r) => r.status !== "completed");
  if (options.category) candidates = candidates.filter((r) => r.category === options.category);

  const inFocus = candidates.filter((r) => r.status === "in_progress" || r.status === "needs_review");
  const unlocked = candidates.filter((r) => r.status === "not_started" && r.prerequisites.every((p) => completedIds.has(p)));
  // In-focus topics first, then unlocked ones — the topic being studied must be finished before a topic that
  // merely appeared earlier in the order (e.g. one added to the curriculum between completed topics) starts.
  const byPriority = (a: TopicProgress, b: TopicProgress) => a.priority - b.priority;
  const pool = [...[...inFocus].sort(byPriority), ...[...unlocked].sort(byPriority)];

  if (options.category || pool.length === 0) return pool;

  const currentCategory = getCurrentCategory(rows, inFocus);
  if (!currentCategory) return pool;

  const sameCategory = pool.filter((r) => r.category === currentCategory);
  if (sameCategory.length === 0) return pool;
  const otherCategory = pool.filter((r) => r.category !== currentCategory);
  return [...sameCategory, ...otherCategory];
}

export async function getNextTopicId(slug: string): Promise<string | null> {
  const rows = await readProgress(slug);
  return pickTopicCandidates(rows)[0]?.id ?? null;
}

// For the background prefetch of upcoming topics (see app/api/prefetch-next/route.ts, a buffer of N
// topics ahead): while the current topic isn't completed yet, plain pickTopicCandidates() would just
// return it again (it stays the top candidate in its own category). Here we need a forecast of "what comes
// next AFTER the current topic (and each following one in the chain) is done" — we pretend, step by step,
// that currentTopicId, then predicted topic #1, then #2, etc. are already completed, and recompute
// candidates against that projection at each step. This is only a forecast: the real outcome afterwards
// can differ (needs_review, a recommended revisit, etc.) — used purely as
// an optimistic hint for cache warming, never as a source of truth for real navigation.
export async function predictNextTopicIds(slug: string, currentTopicId: string, count: number): Promise<string[]> {
  const rows = await readProgress(slug);
  let projected: TopicProgress[] = rows;
  const result: string[] = [];
  let cursorId = currentTopicId;

  for (let i = 0; i < count; i++) {
    projected = projected.map((r) =>
      r.id === cursorId ? { ...r, status: "completed" as const, lastReviewedAt: new Date(Date.now() + i).toISOString() } : r
    );
    const nextId = pickTopicCandidates(projected)[0]?.id;
    if (!nextId || result.includes(nextId)) break;
    result.push(nextId);
    cursorId = nextId;
  }

  return result;
}
