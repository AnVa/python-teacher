import { type NextRequest, NextResponse } from "next/server";
import { getUserLanguage, predictNextTopicIds, readProgress, syncCoveredAspects, type TopicProgress, userSlugValid } from "@/lib/excel";
import { AGENT_RECURSION_LIMIT, createTutorAgent } from "@/lib/langchain/agent";
import { generateMissingExercise } from "@/lib/langchain/exercise-guard";
import { withoutVersionNote } from "@/lib/langchain/prompts/lesson";
import { getOrCreateFacetPlan } from "@/lib/langchain/topic-plan";
import { getLessonState, lessonStateKey, saveLessonState } from "@/lib/lesson/state";
import { recordTopicText } from "@/lib/lesson/topic-coverage";
import { parseLessonBlocks } from "@/lib/lesson-blocks";
import { logEvent } from "@/lib/logging/activity-log";
import { isChatActive, registerPrefetchAbort } from "@/lib/ollama/priority";
import { shared } from "@/lib/utils/shared-state";

interface PrefetchBody {
  user?: string;
  currentTopicId?: string;
}

// Keep a buffer of BUFFER_SIZE upcoming topics warm (not just the next one): some material is absorbed
// quickly (short topics, topics the student already knows), and the student can move through several
// topics in a row faster than the model can generate them one at a time. Called again on every topic
// visit — if part of the buffer is already warm from before, it only tops up what's missing to reach
// BUFFER_SIZE.
const BUFFER_SIZE = 2;

// Guards against a duplicate run of the same warm-up — called from the lesson page on mount, and React
// (especially strict mode in dev) plus multiple open tabs can easily send the request twice.
const inFlight = shared("prefetch-in-flight", () => new Set<string>());

// What a warm-up asks the model for. With a plan only the FIRST facet is requested, same as a real first visit; the within-topic buffer on
// the lesson page picks up the next ones once the student reaches the topic. Without one, the whole topic.
function buildStartMessage(predicted: TopicProgress, plan: string[]): string {
  if (plan.length === 0) {
    return (
      `Let's start the topic "${predicted.topic}" (id: ${predicted.id}, subtopic: ${predicted.subtopic}). ` +
      `Explain it in small steps with a code example and give a practical exercise where the student writes code.`
    );
  }
  const later = plan.length > 1 ? ` Taught LATER, in their own steps — don't use or explain them here: ${plan.slice(1).join("; ")}.` : "";
  return (
    `Explain the facet "${withoutVersionNote(plan[0])}" of the topic "${predicted.topic}" (id: ${predicted.id}) in small ` +
    "steps with a code example. Focus ONLY on this facet — the topic's other facets will be requested " +
    "separately, one at a time. Keep it short — about 250-400 words of explanation and one code example. " +
    "End the facet with a short ```quiz (1-2 questions) on it, then a practical ```exercise in which the student " +
    "WRITES code for this facet — every facet gets both." +
    later
  );
}

// Why a topic is not warmed now, or null when it should be.
function skipReason(user: string, predicted: TopicProgress): string | null {
  if (getLessonState(lessonStateKey(user, predicted.id))) return "already warm";
  // Only warm a genuinely untouched topic: if it already has attempts/a status (e.g. the Quiz safety net recorded something, or the topic
  // was opened in another tab), it may have an accumulated conversation thread — and "let's start the topic from scratch" would be the
  // wrong message, breaking the flow of that history.
  if (predicted.status !== "not_started" || predicted.attempts > 0) return "topic is not fresh";
  // A real chat turn takes priority over prefetch (see lib/ollama/priority.ts) — if the student is already asking something right now,
  // don't start a new background generation and steal local Ollama capacity.
  if (isChatActive()) return "student is currently active";
  if (inFlight.has(`${user}:${predicted.id}`)) return "already running";
  return null;
}

async function warmTopic(user: string, predicted: TopicProgress): Promise<{ id: string; warmed: boolean; reason?: string }> {
  const reason = skipReason(user, predicted);
  if (reason) return { id: predicted.id, warmed: false, reason };
  const stateKey = lessonStateKey(user, predicted.id);
  const flightKey = `${user}:${predicted.id}`;
  inFlight.add(flightKey);

  const abortController = new AbortController();
  registerPrefetchAbort(abortController);

  try {
    // Facet-by-facet plan (see lib/langchain/topic-plan.ts and the docs/DECISIONS.md entry on this feature) — warm
    // only the FIRST facet here, same as a real first visit would; the within-topic buffer on the lesson
    // page picks up prefetching facets 2-3 once the student actually reaches this topic and its page effect
    // re-fires (see app/lesson/[topicId]/page.tsx). A fresh profile with no attempts on `predicted` yet (the
    // only case warmTopic ever runs for — see the "topic is not fresh" guard above) never has any
    // coveredAspects either, so the plan's own planIndex always starts at 0 here — no need to resolve it.
    const plan = await getOrCreateFacetPlan(user, predicted);
    // onlyTools: a facet warm-up is toolless — same reasoning as onlyTools in createTutorAgent.
    const agent = await createTutorAgent(user, { onlyTools: plan.length > 0 ? [] : undefined });
    // Must match /api/chat's thread naming: a facet request lives in its own `user:topicId#facet` thread,
    // which is also where that facet's exercise review will later be sent (see threadId in
    // app/api/chat/route.ts) — warming it into the plain per-topic thread would leave the review with no
    // history of the exercise it's reviewing.
    const threadId = `${user}:${predicted.id}` + (plan.length > 0 ? `#${plan[0]}` : "");
    const startMessage = buildStartMessage(predicted, plan);

    logEvent(`prefetch-next: warming topic ${predicted.id} for ${user}`);
    const startedAt = Date.now();

    let fullText = "";
    const eventStream = await agent.stream(
      { messages: [{ role: "user", content: startMessage }] },
      {
        configurable: { thread_id: threadId },
        streamMode: "messages",
        signal: abortController.signal,
        recursionLimit: AGENT_RECURSION_LIMIT,
      }
    );
    for await (const chunk of eventStream) {
      const [message] = chunk as [{ content?: unknown; getType?: () => string }, unknown];
      const type = typeof message?.getType === "function" ? message.getType() : "unknown";
      if (type !== "ai") continue;
      const content = typeof message?.content === "string" ? message.content : "";
      if (content) fullText += content;
    }

    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    if (!fullText.trim()) {
      logEvent(`prefetch-next: topic ${predicted.id} — empty model reply after ${seconds}s, cache not saved`, "error");
      return { id: predicted.id, warmed: false, reason: "empty reply" };
    }

    // Same exercise guarantee as /api/chat (see lib/langchain/exercise-guard.ts) for a warmed first facet.
    if (plan.length > 0 && !/```exercise\b/.test(fullText)) {
      const block = await generateMissingExercise(fullText, startMessage, await getUserLanguage(user));
      if (block) fullText += `\n\n${block}\n`;
    }

    const parsed = parseLessonBlocks(fullText);
    const finalBlocks = parsed.length > 0 ? parsed : [{ kind: "theory" as const, markdown: fullText }];
    saveLessonState(stateKey, finalBlocks, 0, plan.length > 0 ? { plan, planIndex: 1 } : undefined);
    // Same aspect-coverage tracking as regular /api/chat for the old whole-topic warm-up (no plan) —
    // otherwise a prewarmed topic would get a "free pass" on the coverage gate in updateProgress().
    // With a plan, coverage of plan[0] is NOT recorded here: the student hasn't seen it yet (this is a
    // warm-up ahead of them) — the lesson page records it when it restores and displays this batch.
    recordTopicText(user, predicted.id, fullText);
    if (plan.length === 0) await syncCoveredAspects(user, predicted.id);
    logEvent(`prefetch-next: topic ${predicted.id} warmed in ${seconds}s (${finalBlocks.length} blocks)`, "success");
    return { id: predicted.id, warmed: true };
  } catch (err) {
    if (abortController.signal.aborted) {
      logEvent(`prefetch-next: topic ${predicted.id} — interrupted by a real chat turn, cache not saved`);
      return { id: predicted.id, warmed: false, reason: "interrupted by an active chat" };
    }
    const msg = err instanceof Error ? err.message : String(err);
    logEvent(`prefetch-next: error on topic ${predicted.id} — ${msg}`, "error");
    return { id: predicted.id, warmed: false, reason: msg };
  } finally {
    inFlight.delete(flightKey);
    registerPrefetchAbort(null);
  }
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => null)) as PrefetchBody | null;
  if (!body?.user || !userSlugValid(body.user) || !body.currentTopicId) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const { user, currentTopicId } = body;

  // predictNextTopicIds is only an optimistic forecast chain (see lib/excel/): the real next topic
  // afterwards can differ (needs_review, a recommended revisit). A miss here
  // breaks nothing — the lesson page always asks for the real next topic on an actual transition, and if
  // it doesn't match what was warmed, it just generates normally.
  const predictedIds = await predictNextTopicIds(user, currentTopicId, BUFFER_SIZE).catch(() => []);
  if (predictedIds.length === 0) {
    return NextResponse.json({ skipped: true, reason: "no forecast" });
  }

  const rows = await readProgress(user);
  const results: { id: string; warmed: boolean; reason?: string }[] = [];

  // Sequentially, not in parallel: it's a local model on a single Ollama process — parallel generations
  // would compete for the same resources (GPU/CPU) and wouldn't be faster overall, only risking timeouts/
  // degradation of both generations at once.
  for (const id of predictedIds) {
    const predicted = rows.find((r) => r.id === id);
    if (!predicted) {
      results.push({ id, warmed: false, reason: "topic not found" });
      continue;
    }
    results.push(await warmTopic(user, predicted));
  }

  return NextResponse.json({ ok: true, predictedIds, results });
}
