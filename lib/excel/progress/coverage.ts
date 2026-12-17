import { checkTopicCoverage } from "../../lesson/topic-coverage";
import { hasAspect, mergeAspects } from "./aspects";
import { readProgress } from "./read";
import { updateProgress } from "./update";

// Called from app/api/chat/route.ts after every agent reply about a topic — the heuristic in
// checkTopicCoverage() (lib/lesson/topic-coverage.ts) compares the accumulated text against the subtopic's
// aspects and returns which ones are already covered; the result here is MERGED (not replacing) with the
// existing persistent list — once an aspect is confirmed it should never "disappear" just because a later
// reply doesn't mention it. Only writes to Excel if the list actually grew, to avoid taking the file lock
// on every single message.
export async function syncCoveredAspects(slug: string, topicId: string): Promise<void> {
  const rows = await readProgress(slug);
  const row = rows.find((r) => r.id === topicId);
  if (!row) return;

  const { covered } = checkTopicCoverage(slug, topicId, row.subtopic);
  const merged = mergeAspects(row.coveredAspects, covered);
  const isNew = covered.some((a) => !hasAspect(row.coveredAspects, a));
  if (!isNew) return;

  await updateProgress(slug, [{ id: topicId, coveredAspects: merged }]);
}

// A PRECISE alternative to syncCoveredAspects() — marks exactly the given facet(s) as covered, with no
// text heuristic involved at all. Used by the facet-by-facet flow (see lib/langchain/topic-plan.ts and the
// docs/DECISIONS.md entry on it), where the server already knows EXACTLY which facet was requested in a given
// /api/chat call (the client names it explicitly, see buildFacetMessage/context.facet) — there's no need to
// guess from the reply text whether a facet was "mentioned" when we already know it's the one that was
// actually taught. Found necessary after a real, confirmed case of data corruption:
// checkTopicCoverage()'s token-stem heuristic (deliberately loose, designed for a different purpose — a
// blunt safety net against a facet being skipped across a WHOLE topic's conversation) marked ALL of a
// topic's facets covered after just the FIRST one was ever requested, because the model's own closing line
// ("want me to explain while/break/continue/else next?") was enough to stem-match the rest — confirmed live
// in a user's real progress.xlsx (attempts: 1, coveredAspects already listing all 5 facets of "Loops").
// Same merge-not-replace semantics as syncCoveredAspects (an aspect never "disappears" once confirmed).
export async function markFacetsCovered(slug: string, topicId: string, facets: string[]): Promise<void> {
  if (facets.length === 0) return;
  const rows = await readProgress(slug);
  const row = rows.find((r) => r.id === topicId);
  if (!row) return;

  const merged = mergeAspects(row.coveredAspects, facets);
  const isNew = facets.some((f) => !hasAspect(row.coveredAspects, f));
  if (!isNew) return;

  await updateProgress(slug, [{ id: topicId, coveredAspects: merged }]);
}
