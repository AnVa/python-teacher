import { hasAspect, readProgress, topicAspects } from "@/lib/excel";
import { formatPartScores } from "@/lib/excel/progress/part-scores";
import { practiceExhausted } from "@/lib/lesson/mastery";
import { logEvent } from "@/lib/logging/activity-log";
import { createHelperModel } from "@/lib/ollama/config";

// The teacher's judgement at the end of a topic. The app collects the facts (which quiz questions were missed, which exercise
// requirements were not met, per part: the notes tagged "[part]" in the Difficulties cell) and the model, like a teacher, decides
// from them whether each part with trouble is really learned or needs another round. The app keeps the limits: a part with no
// trouble is never questioned, and once the student has practised a lot the teacher stops sending them back (the share rule
// of lib/lesson/mastery.ts decides then), so nobody is held in a topic for ever.
const ASSESSMENT_SCHEMA = {
  type: "object",
  properties: {
    parts: {
      type: "array",
      items: {
        type: "object",
        properties: { part: { type: "string" }, learned: { type: "boolean" }, reason: { type: "string" } },
        required: ["part", "learned", "reason"],
      },
    },
  },
  required: ["parts"],
} as const;

export interface PartFacts {
  part: string;
  confirmed: boolean;
  notes: string[];
  // Best scores (1-10) of its quiz and exercise, e.g. "quiz 8, exercise 5"; empty when none.
  scores: string;
}

function buildAssessmentPrompt(topic: string, parts: PartFacts[]): string {
  const facts = parts
    .map(
      (p) =>
        `- ${p.part} (${p.confirmed ? "passed, but with slips" : "NOT passed"}${p.scores ? `, scores of 1-10: ${p.scores}` : ""}): ${p.notes.join("; ")}`
    )
    .join("\n");
  return (
    `You are a Python teacher deciding whether a student has learned the parts of the topic "${topic}" that gave them trouble. ` +
    "Below, for each such part, is what went wrong (quiz questions missed, exercise requirements not met). Judge like a teacher: " +
    "one slip on a side detail of a part that was otherwise passed means the part is learned (learned: true); a missed core idea, " +
    "a failed exercise, or the same kind of mistake repeated means the student must go back to it (learned: false). Give a reason in " +
    "one short sentence that says WHAT to explain again (the idea the student does not have), never a general remark. Include every part below.\n" +
    `Reply with JSON {"parts": [{"part": "...", "learned": true, "reason": "..."}]}.\n\nFacts:\n${facts}`
  );
}

// The parts to send the student back to, each with a reason; empty when nothing needs it, the teacher found everything
// learned, or the student has practised enough already. A failed model call also gives an empty list: the rule-based gate decides.
export async function assessTopic(slug: string, topicId: string): Promise<{ part: string; reason: string }[]> {
  const row = (await readProgress(slug).catch(() => [])).find((r) => r.id === topicId);
  if (!row || row.status === "completed") return [];
  const aspects = topicAspects(row.subtopic, row.facetPlan);
  if (aspects.length === 0 || practiceExhausted(row.attempts, aspects.length)) return [];
  const notes = row.difficulties.split("; ").filter(Boolean);
  const troubled: PartFacts[] = aspects
    .map((part) => ({
      part,
      confirmed: hasAspect(row.confirmedAspects, part),
      scores: formatPartScores({
        x: row.partScores[Object.keys(row.partScores).find((k) => k.toLowerCase() === part.toLowerCase()) ?? ""] ?? {},
      }).replace(/^x:\s*/, ""),
      notes: notes.filter((n) => n.includes(`[${part}]`) && !n.startsWith("Revisit")).map((n) => n.replace(`[${part}]`, "").trim()),
    }))
    .filter((p) => p.notes.length > 0 || !p.confirmed);
  if (troubled.length === 0) return [];
  try {
    const res = await createHelperModel("topic assessment", { format: ASSESSMENT_SCHEMA }).invoke([
      { role: "user", content: buildAssessmentPrompt(row.topic, troubled) },
    ]);
    const parsed = JSON.parse(String(res.content)) as { parts?: { part?: unknown; learned?: unknown; reason?: unknown }[] };
    const judged = Array.isArray(parsed.parts) ? parsed.parts : [];
    const revisit: { part: string; reason: string }[] = [];
    for (const t of troubled) {
      const verdict = judged.find((j) => typeof j.part === "string" && j.part.trim().toLowerCase() === t.part.toLowerCase());
      // An unconfirmed part is never "learned" just because the model said so: the app's own evidence (a quiz or exercise not
      // passed) stands unless the student later passes it, which confirms the part. The teacher can only be stricter there.
      if (!t.confirmed || (verdict && verdict.learned === false)) {
        revisit.push({
          part: t.part,
          reason: typeof verdict?.reason === "string" && verdict.reason.trim() ? verdict.reason : "go over it again",
        });
      }
    }
    logEvent(
      `assessTopic: ${topicId} for ${slug} — ${revisit.length === 0 ? "all learned" : `back to: ${revisit.map((r) => `${r.part} (${r.reason})`).join("; ")}`}`,
      "info"
    );
    return revisit;
  } catch (err) {
    logEvent(`assessTopic: ${topicId} could not be assessed — ${err instanceof Error ? err.message : String(err)}`, "error");
    return [];
  }
}
