import { appendSessionLog, markFacetsCovered, syncCoveredAspects } from "@/lib/excel";
import { getLessonState, lessonStateKey, saveLessonState } from "@/lib/lesson/state";
import { recordTopicText } from "@/lib/lesson/topic-coverage";
import { parseLessonBlocks } from "@/lib/lesson-blocks";
import { logEvent } from "@/lib/logging/activity-log";
import type { ChatRequest } from "./request";

// Records what a finished reply covered. Runs whether or not the client stayed for the reply — otherwise a student who
// left would get a free pass on the coverage check next time. A background (prefetch) request records no coverage: its
// facet hasn't been shown yet (the lesson page records it when it displays the batch). With a named facet exactly that
// facet is marked (no text heuristic); without one the heuristic sync is the only signal there is.
export function trackCoverage(req: ChatRequest, text: string): void {
  const { user, topicId, facet, isPrefetch } = req;
  if (!topicId) return;
  recordTopicText(user, topicId, text);
  if (isPrefetch) return;
  const sync = facet ? markFacetsCovered(user, topicId, [facet]) : syncCoveredAspects(user, topicId);
  sync.catch((err) => logEvent(`syncCoveredAspects: error — ${err instanceof Error ? err.message : String(err)}`, "error"));
  // The session log is kept by the app too: an explained part is one entry.
  if (req.isFacetExplanation && facet) {
    appendSessionLog(user, { topicId, type: "theory", summary: `Explained: ${facet}`, mistakes: "", agentNotes: "" }).catch((err) =>
      logEvent(`session log: error — ${err instanceof Error ? err.message : String(err)}`, "error")
    );
  }
}

// Saves a lesson step's reply to the lesson state, for the cases where the client isn't there to receive it (it
// disconnected, or an error cut the reply short): the student then sees finished content on the next visit instead of
// triggering a regeneration that can take minutes.
export function saveReplyToLessonState(req: ChatRequest, text: string): void {
  const { user, topicId, facet } = req;
  if (!text.trim() || !req.isLessonStep || !topicId) return;
  const parsed = parseLessonBlocks(text);
  const finalBlocks = parsed.length > 0 ? parsed : [{ kind: "theory" as const, markdown: text }];
  // For a facet request also advance the cached plan position past THIS facet, as the client's applyLessonReply would
  // have. Otherwise the restored batch is attributed to the previous facet (the wrong confirmedAspects target) and
  // this facet is generated again.
  const key = lessonStateKey(user, topicId);
  const plan = getLessonState(key)?.plan;
  const facetIdx = facet && plan ? plan.indexOf(facet) : -1;
  saveLessonState(key, finalBlocks, 0, facetIdx >= 0 && plan ? { plan, planIndex: facetIdx + 1 } : undefined);
  logEvent(`POST /api/chat: result saved to lesson-state for topic ${topicId} (${finalBlocks.length} blocks)`, "success");
}
