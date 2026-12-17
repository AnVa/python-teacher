import { MASTERY_SHARE, MASTERY_SHARE_AFTER_PRACTICE, practiceExhausted } from "@/lib/lesson/mastery";
import { MIN_ATTEMPTS_FOR_COMPLETED } from "../schema";
import { hasListEntry, topicAspects } from "./aspects";

export interface GateInput {
  // Attempts including the update being applied.
  finalAttempts: number;
  // The aspect check also runs for English profiles whose topic has no facet plan (see below); it always runs when a plan
  // is stored.
  englishProfile: boolean;
  subtopic: string;
  // The "Facet plan" cell: one facet per line (empty = no plan).
  facetPlanText: string;
  // The "Covered aspects" cell (", "-joined) — facets explained.
  coveredText: string;
  // Confirmed aspects including this update's own additions — facets with a completed task.
  confirmedAspects: string[];
}

export type GateVerdict = { allowed: true } | { allowed: false; reason: string; note?: string };

// Whether a topic may become `completed`. The prompt asks for it, but small models rush anyway, so it is enforced at the
// data level; a refused topic goes back to `needs_review`.
//  1. At least MIN_ATTEMPTS_FOR_COMPLETED independent confirmations.
//  2. Every declared aspect was EXPLAINED and has a completed TASK. The two are separate: "explained" is true as soon as a
//     facet's theory is shown, so a topic could otherwise close with all its attempts spent on one facet's quiz while the
//     others had no task at all. The lists are persistent (Excel), so the check survives a restart.
//     Aspects are the facet plan's titles when a plan exists, else the subtopic. The check runs for every language when
//     there is a plan (its titles are stored as-is, not matched by the language-dependent text heuristic); without a
//     plan only English profiles are checked, since the curriculum's subtopics are English.
export function checkCompletionGate(input: GateInput): GateVerdict {
  if (input.finalAttempts < MIN_ATTEMPTS_FOR_COMPLETED) {
    return { allowed: false, reason: `only ${input.finalAttempts} attempt(s), need >=${MIN_ATTEMPTS_FOR_COMPLETED}` };
  }
  if (!input.englishProfile && input.facetPlanText.trim() === "") return { allowed: true };

  const aspects = topicAspects(input.subtopic, input.facetPlanText.split("\n"));
  const confirmedText = input.confirmedAspects.join(", ");
  const notExplained = aspects.filter((a) => !hasListEntry(input.coveredText, a));
  const noTask = aspects.filter((a) => !hasListEntry(confirmedText, a));
  // Most parts confirmed is enough, not all (see MASTERY_SHARE in schema.ts); every part must have been explained.
  const confirmedCount = aspects.length - noTask.length;
  const practiced = practiceExhausted(input.finalAttempts, aspects.length);
  const needed = Math.ceil(aspects.length * (practiced ? MASTERY_SHARE_AFTER_PRACTICE : MASTERY_SHARE));
  if (notExplained.length === 0 && confirmedCount >= needed) return { allowed: true };

  const parts: string[] = [];
  if (notExplained.length > 0) parts.push(`not yet explained: ${notExplained.join(", ")}`);
  if (confirmedCount < needed)
    parts.push(`confirmed ${confirmedCount} of ${aspects.length} parts, need ${needed}: still open: ${noTask.join(", ")}`);
  return { allowed: false, reason: parts.join("; "), note: `Aspects ${parts.join("; ")}.` };
}
