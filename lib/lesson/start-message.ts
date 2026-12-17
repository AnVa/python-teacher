import type { TopicProgress } from "@/lib/excel";
import { hasAspect } from "@/lib/excel/progress/aspects";
import type { LessonRequest } from "@/lib/langchain/prompts/lesson";

// Where a lesson resumes when there is no saved batch (always the case after a server restart): Excel is the source
// of truth. The first facet of the stored plan that is not yet in `confirmedAspects` (a quiz/exercise was really
// completed for it) is next; all confirmed → the plan length (the post-plan consolidation phase). Titles are
// compared exactly (case-insensitive): `confirmedAspects` stores the plan's own facet titles, never a text heuristic.
export function resumePlanIndex(plan: string[], confirmedAspects: string[]): number {
  const firstOpen = plan.findIndex((f) => !hasAspect(confirmedAspects, f));
  return firstOpen === -1 ? plan.length : firstOpen;
}

// The message that starts (or resumes) a lesson when nothing is saved.
//  - With a plan, a facet-targeted request names exactly which facet to explain first.
//  - A plan whose facets are all confirmed goes to the consolidation message (which says the facets were taught in
//    separate steps — the generic "continue from our history" invites a made-up recap).
//  - Without a plan (no subtopic facets, planning failed): the old whole-topic wording. "Fresh" is judged by
//    `attempts` alone, NOT `status`: merely opening a topic flips its status to in_progress and that survives a
//    restart, while the conversation thread does not — resuming "from history" on an empty thread made the model
//    invent a recap of material never taught. `attempts` only grows from real quiz/exercise interaction.
export function buildStartMessage(opts: {
  plan: string[];
  planIndex: number;
  topic: TopicProgress | null;
  topicId: string;
}): LessonRequest {
  const { plan, planIndex, topic, topicId } = opts;
  if (plan.length > 0 && planIndex < plan.length) {
    return {
      kind: "facet",
      facet: plan[planIndex],
      topicName: topic?.topic ?? topicId,
      topicId,
      earlier: plan.slice(0, planIndex),
      later: plan.slice(planIndex + 1),
    };
  }
  if (plan.length > 0) return { kind: "continue", plan };
  return {
    kind: "topic-start",
    topicId,
    topic: topic ? { name: topic.topic, subtopic: topic.subtopic, attempts: topic.attempts, status: topic.status } : null,
  };
}
