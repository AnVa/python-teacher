import { topicNote } from "./topic-notes";

// Prompts of the lesson flow: the "continue" step and one facet of a topic. All agent-facing wording lives in
// lib/langchain/prompts/; these are plain text builders, so the lesson page and the background prefetch can call them
// directly (moving them behind /api/chat as structured requests, like prompts/exercise.ts, is the next step).
export const CONTINUE_MESSAGE =
  "The student went through the previous block and is ready to continue. Give the next step on the current " +
  "topic: a quiz on what was just explained, then a practical exercise where the student writes code, or more theory if " +
  "something is still missing. Use exactly one ```quiz block and one ```exercise block with ONE task — never several " +
  "tasks at once, never a task as a plain ```python block, never questions with lettered A) B) options in the text.";

// The post-plan "continue" phase runs on the plain per-topic thread, while every facet was explained in its
// own per-facet thread (see threadId in app/api/chat/route.ts) — so that thread has none of the facet
// explanations in its history. Without saying so, the model would either re-explain everything or, worse,
// confidently "recap" material from the curriculum's subtopic list as if it remembered teaching it (the
// hallucination documented in docs/DECISIONS.md). State it explicitly instead.
// `unconfirmed` — the parts of the topic the student has not yet shown mastery of (a quiz not passed, an exercise not accepted),
// worked out by the server from the progress file. It replaces the model asking for that itself with a tool: the topic closes
// by itself when nothing is left, so a "continue" request only comes while something is.
export function buildContinueMessage(plan: string[], unconfirmed: string[] = [], troubles: string[] = []): string {
  if (plan.length === 0) return CONTINUE_MESSAGE;
  return (
    CONTINUE_MESSAGE +
    " Note: every facet of this topic was already explained to the student in its own separate step, " +
    `which is NOT part of this conversation's history: ${plan.join("; ")}. Don't re-explain them from ` +
    "scratch and don't claim to recall specific details of those explanations — move on to consolidation." +
    (unconfirmed.length > 0
      ? ` The student has NOT yet shown mastery of: ${unconfirmed.join("; ")}. Aim the quiz and the exercise at exactly these ` +
        "parts (combine them if there are several)."
      : "") +
    (troubles.length > 0
      ? ` What went wrong so far (from the student's work and your own judgement): ${troubles.join("; ")}. Explain the missing idea again, ` +
        "differently from before and briefly, with a new example, and then check it with the quiz and the exercise."
      : "")
  );
}

// How many topics are generated in a reply dropped from "the whole topic, exhaustively" to "one named
// facet at a time" — see lib/langchain/topic-plan.ts and the facet-by-facet buffering effects below. Used
// for both the very first request about a topic and every subsequent facet request.
// `earlierFacets` — the plan's facets BEFORE this one. Each facet runs in its own thread (see threadId in
// app/api/chat/route.ts), so without this the model has no idea what the student has already been taught:
// it can't build on it (e.g. use range() in a while-loop example) and tends to re-explain basics or, worse,
// use constructs from LATER facets in examples/exercises. Listing them lets it assume exactly that much.
// Python-version notes ("(Python 3.10+)") in curriculum names are for the curriculum, not for teaching: they made the
// model dwell on the version. Removed from every name that goes into a lesson request.
export function withoutVersionNote(name: string): string {
  return name.replace(/\s*\((?:Python\s*)?\d+\.\d+\+?\)/gi, "").trim();
}

export function buildFacetMessage(
  facet: string,
  topicName: string,
  topicId: string,
  earlierFacets: string[] = [],
  laterFacets: string[] = []
): string {
  facet = withoutVersionNote(facet);
  topicName = withoutVersionNote(topicName);
  earlierFacets = earlierFacets.map(withoutVersionNote);
  laterFacets = laterFacets.map(withoutVersionNote);
  return (
    `Explain the facet "${facet}" of the topic "${topicName}" (id: ${topicId}) in small steps with a code ` +
    "example. Focus ONLY on this facet — the topic's other facets will be requested separately, one at a " +
    "time, so there's no need to also mention them here. Keep it short — about 250-400 words of explanation " +
    "and one code example (the next facet comes in its own step). End the facet with a practical ```exercise in which " +
    "the student WRITES code for this facet (learning to code means writing code). Before the exercise, give a short " +
    "quiz (1-2 questions) on this facet — every facet gets both a quiz and an exercise, never only one of them. " +
    "Start the reply directly with the explanation itself: no plan, no checklist of these requirements, no notes to yourself " +
    '("Self-correction", "Starting generation"). The explanation comes first and is never skipped.' +
    (earlierFacets.length > 0
      ? ` Already taught to the student earlier in this topic (in separate steps, not in this conversation): ` +
        `${earlierFacets.join("; ")}. You may use and build on these in examples, quizzes and exercises without ` +
        "re-explaining them."
      : "") +
    (laterFacets.length > 0 ? ` Taught LATER, in their own steps — don't use or explain them here: ${laterFacets.join("; ")}.` : "")
  );
}

// What the lesson page asks the tutor for. The page sends this descriptor and /api/chat turns it into the prompt
// (buildLessonMessage), so the wording is not scattered over components and hooks.
export type LessonRequest =
  | { kind: "continue"; plan: string[]; unconfirmed?: string[]; troubles?: string[] }
  | { kind: "facet"; facet: string; topicName: string; topicId: string; earlier: string[]; later: string[] }
  // A topic without a facet plan: first start, first visit of a topic, or coming back to a started one.
  | { kind: "topic-start"; topicId: string; topic: { name: string; subtopic: string; attempts: number; status: string } | null };

export function buildLessonMessage(request: LessonRequest): string {
  if (request.kind === "continue") return buildContinueMessage(request.plan, request.unconfirmed, request.troubles);
  if (request.kind === "topic-start") return buildTopicStartMessage(request.topicId, request.topic);
  return buildFacetMessage(request.facet, request.topicName, request.topicId, request.earlier, request.later) + topicNote(request.topicId);
}

// A short label for the client log (the full prompt is logged by the server).
export function describeLessonRequest(request: LessonRequest): string {
  return request.kind === "facet"
    ? `facet "${request.facet}"`
    : request.kind === "continue"
      ? "continue the lesson"
      : `start of topic ${request.topicId}`;
}

function buildTopicStartMessage(
  topicId: string,
  topic: { name: string; subtopic: string; attempts: number; status: string } | null
): string {
  if (!topic) {
    return `Explain the topic ${topicId} in small steps with a code example, then give a practical exercise where the student writes code (plus a quiz if useful).`;
  }
  if (topic.attempts === 0) {
    return `Let's start the topic "${topic.name}" (${topic.subtopic}). Explain it in small steps with a code example, then give a practical exercise where the student writes code (plus a quiz if useful).`;
  }
  return (
    `We already started the topic "${topic.name}" before (current status: ${topic.status}). Don't explain ` +
    "everything from scratch — continue from where we left off, based on our conversation history above. " +
    "If you need to briefly remind the student where we stopped, do it in 1-2 sentences, not by repeating all the theory."
  );
}
