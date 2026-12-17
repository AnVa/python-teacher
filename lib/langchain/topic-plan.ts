import { type TopicProgress, updateProgress } from "@/lib/excel";
import { createHelperModel } from "@/lib/ollama/config";
import { buildFacetPlanPrompt } from "./prompts/topic";

// Breaks a topic down into an ordered list of facets/sub-steps for facet-by-facet teaching, instead of the
// old "explain the whole topic exhaustively in one reply" approach (see lib/langchain/prompts/system.ts,
// narrowed to one facet at a time as part of this feature — see docs/DECISIONS.md). Seeded from the curriculum's
// own `subtopic` field (already a comma-separated facet list used by coveredAspects/missingAspects — see
// lib/lesson/topic-coverage.ts), so the base breakdown is free and deterministic; the model is only asked to ADD
// extra steps on top of that base list when the topic is broad enough to genuinely need them (the motivating
// case: a library topic whose subtopic facets are individually still large). A plain, tool-free, cheap
// Ollama call — same "mechanical helper task" mold as lib/lesson/topic-i18n.ts/lib/langchain/quiz-recovery.ts, not
// the full tutoring agent (no tools, no thinking needed for titling a handful of steps).

export interface PlannableTopic {
  topic: string;
  subtopic: string;
  level: string;
}

function baseFacets(subtopic: string): string[] {
  return subtopic
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// On any failure (bad JSON, an empty/invalid list, a network/model error) this falls back to the base
// curriculum facets directly — planning is a nice-to-have refinement over the free, deterministic base
// list, never something the lesson can be blocked on. This mirrors every other best-effort fallback in this
// codebase (see the whole repair-function family in lib/lesson-blocks/).
export async function planTopicSteps(row: PlannableTopic): Promise<string[]> {
  const base = baseFacets(row.subtopic);
  if (base.length === 0) return [];

  try {
    const model = createHelperModel("facet plan");
    const res = await model.invoke([
      {
        role: "user",
        content: buildFacetPlanPrompt(row, base),
      },
    ]);
    const raw = String(res.content).trim();
    const match = raw.match(/\[[\s\S]*\]/);
    const parsed: unknown = JSON.parse(match ? match[0] : raw);
    if (!Array.isArray(parsed)) return base;
    const steps = parsed.filter((s): s is string => typeof s === "string" && s.trim().length > 0).map((s) => s.trim());
    // The plan drives resuming and the completion gate, so a sloppy one is worse than the curriculum's own list:
    // repeated titles would never both be "explained", a plan shorter than the base list means a facet was dropped,
    // and a very long one is a rambling answer. Any of these falls back to the base list.
    const seen = new Set<string>();
    const unique = steps.filter((s) => {
      const key = s.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return unique.length >= base.length && unique.length <= Math.max(15, base.length * 2) ? unique : base;
  } catch {
    return base;
  }
}

// The plan stored in the student's Excel row ("Facet plan" column — Excel is the single source of truth for
// topic progress), computing and saving it on the topic's first use. Reusing the stored titles matters:
// confirmedAspects records these exact titles, and the lesson resumes at the first one not confirmed — a
// re-planned list with even slightly different wording would no longer line up with it.
export async function getOrCreateFacetPlan(slug: string, row: TopicProgress): Promise<string[]> {
  if (row.facetPlan.length > 0) return row.facetPlan;
  const plan = await planTopicSteps(row);
  if (plan.length > 0) await updateProgress(slug, [{ id: row.id, facetPlan: plan }]);
  return plan;
}
