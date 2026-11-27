"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import LessonChrome from "@/components/lesson/LessonChrome";
import LessonStep from "@/components/lesson/LessonStep";
import { useLessonPrefetch } from "@/hooks/useLessonPrefetch";
import { useLessonSession } from "@/hooks/useLessonSession";
import { useModelStatus } from "@/hooks/useModelStatus";
import { clientLog } from "@/lib/client-log";
import type { TopicProgress } from "@/lib/excel";
import { describeLessonRequest, type LessonRequest } from "@/lib/langchain/prompts/lesson";
import { streamChat, verifyQuizzes } from "@/lib/lesson/requests";
import { cleanRestoredBlocks, reparseSavedBlocks } from "@/lib/lesson/restore";
import { buildStartMessage, resumePlanIndex } from "@/lib/lesson/start-message";
import { describeLessonBlock, type LessonBlock, parseLessonBlocks, previewFirstStep } from "@/lib/lesson-blocks";
import { patchProgress, patchProgressAndWait } from "@/lib/utils/progress-api";

// The lesson page: shows one step (theory, quiz or exercise) at a time and asks the model for the next one.
// Profile/topic loading is in useLessonSession, background generation in useLessonPrefetch, the screen in
// components/lesson/*; this file only ties them together — the current batch of steps, requesting a reply and
// applying it, restoring a saved batch, and moving on.
export default function LessonPage() {
  const params = useParams<{ topicId: string }>();
  const router = useRouter();
  const topicId = decodeURIComponent(params.topicId);

  const { userSlug, allProgress, topic, topicLoaded, language, header } = useLessonSession(topicId);

  // The current batch of steps and the position in it.
  const [blocks, setBlocks] = useState<LessonBlock[]>([]);
  const [blockIndex, setBlockIndex] = useState(0);
  const blockIndexRef = useRef(0);
  const verifyingRef = useRef<Promise<void> | null>(null);
  const blocksRef = useRef<LessonBlock[]>([]);
  useEffect(() => {
    blockIndexRef.current = blockIndex;
  }, [blockIndex]);
  useEffect(() => {
    blocksRef.current = blocks;
  }, [blocks]);
  // Incremented whenever `blocks` is replaced by a genuinely NEW batch (a fresh reply or a restored state), not on
  // plain navigation inside a batch. With blockIndex it forms the `key` of the step: two consecutive quiz/exercise
  // components would otherwise share one instance and the second would open already "checked". blockIndex alone
  // isn't enough — two single-block batches in a row both sit at index 0.
  const [blockBatchId, setBlockBatchId] = useState(0);
  const [blockReady, setBlockReady] = useState(false); // whether "Next" can be clicked
  const [loadingBlock, setLoadingBlock] = useState(false);
  // The first step is on screen (preview) while the model is still writing the rest of the reply.
  const [generatingRest, setGeneratingRest] = useState(false);
  const previewRef = useRef<string | null>(null);
  const openedCompletedRef = useRef(false);
  // A completed topic opened again is a revision: it starts from the beginning and nothing is written to the progress file.
  const [revision, setRevision] = useState(false);
  // The exercise editor's current text, forwarded to the chat (see LessonChrome).
  const [studentCode, setStudentCode] = useState("");
  const modelState = useModelStatus(loadingBlock);
  const [loadError, setLoadError] = useState<string | null>(null);
  // Which facet the SHOWN batch was generated for (undefined after the plan, or without a plan). State, not a ref: it
  // is passed down during render. A quiz/exercise Check confirms this facet in Excel.
  const [currentBatchFacet, setCurrentBatchFacet] = useState<string | undefined>(undefined);

  // The facet-by-facet plan and the index of the NEXT facet to request. Refs: nothing renders from them, and the
  // async mount callback reads them synchronously, before React would re-render with new state. planIndexRef advances
  // the moment a facet's reply is applied, not when the student finishes clicking through its screens.
  const planRef = useRef<string[]>([]);
  const planIndexRef = useRef(0);
  const startedRef = useRef(false);
  // Guards handleNext() against a fast double click: the first call consumes the prefetched promise, a concurrent
  // second one would find it gone and start a fresh, blocking generation. A ref, because it must be readable and
  // writable synchronously, without waiting for a render.
  const advancingRef = useRef(false);

  const { nextRoundRef, facetBufferRef } = useLessonPrefetch({
    userSlug,
    topicId,
    topic,
    blocks,
    blockIndex,
    blockReady,
    planRef,
    planIndexRef,
  });

  // Reset topic-scoped state when the topic changes (Next.js reuses this component across topics). During render, for
  // the same reason as in useLessonSession.
  const [resetForTopicId, setResetForTopicId] = useState(topicId);
  if (resetForTopicId !== topicId) {
    setResetForTopicId(topicId);
    setBlocks([]);
    setBlockIndex(0);
    setBlockBatchId((n) => n + 1);
    setBlockReady(false);
    setLoadError(null);
    setCurrentBatchFacet(undefined);
  }
  // Refs must not be written during render (a render can be discarded), so their reset is an effect.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the topic changes: topicId is the trigger, not a value the effect reads
  useEffect(() => {
    startedRef.current = false;
    planRef.current = [];
    planIndexRef.current = 0;
    advancingRef.current = false;
  }, [topicId]);

  // Theory can be continued at once, a quiz/exercise only after "Check" (the steps call onChecked). Keyed on
  // blockIndex AND blocks.length: a fresh batch resets blockIndex to 0, which on the first load is its old value, so
  // blockIndex alone never re-fired and "Next" stayed disabled on a topic's first screen.
  const currentBlock = blocks[blockIndex];
  const [blockReadyKey, setBlockReadyKey] = useState("");
  const currentBlockReadyKey = `${blockIndex}:${blocks.length}`;
  if (blockReadyKey !== currentBlockReadyKey) {
    setBlockReadyKey(currentBlockReadyKey);
    setBlockReady(currentBlock?.kind === "theory");
  }

  function persistLessonState(nextBlocks: LessonBlock[], nextIndex: number) {
    // A completed topic is only revisited: nothing about it is saved, so it opens from the beginning every time.
    if (!userSlug || openedCompletedRef.current) return;
    fetch("/api/lesson-state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user: userSlug,
        topic: topicId,
        blocks: nextBlocks,
        blockIndex: nextIndex,
        // Omitted without a plan: the server then keeps whatever it already cached (saveLessonState's planFields).
        ...(planRef.current.length > 0 ? { plan: planRef.current, planIndex: planIndexRef.current } : {}),
      }),
    }).catch(() => {});
  }

  // Applies a (possibly still running) model reply as the next batch. Shared by loadNext() (a visible request) and
  // advanceToNext() (consuming a prefetched reply). `planIndexForThisRequest` is set only when the reply was requested
  // FOR a specific facet: planIndexRef then moves past it. Left undefined for the generic "continue" step.
  async function applyLessonReply(promise: Promise<string>, planIndexForThisRequest?: number) {
    setLoadingBlock(true);
    setLoadError(null);
    try {
      const text = await promise;
      const parsed = parseLessonBlocks(text);
      const finalBlocks: LessonBlock[] =
        parsed.length > 0
          ? parsed
          : [{ kind: "theory", markdown: text || "The tutor hasn't replied yet. Try opening the chat and asking." }];
      // Shown right away. The checks (example runs, quiz answers, repairs) run in the background and replace the batch
      // only if they changed something AND the structure is the same — so the screen never jumps.
      setCurrentBatchFacet(planIndexForThisRequest !== undefined ? planRef.current[planIndexForThisRequest] : undefined);
      const previewed = previewRef.current;
      previewRef.current = null;
      setBlocks(finalBlocks);
      // The preview is the same first step: keep its identity so the screen doesn't remount or jump.
      const sameFirst = previewed !== null && finalBlocks[0]?.kind === "theory" && finalBlocks[0].markdown === previewed;
      if (!sameFirst) {
        setBlockIndex(0);
        setBlockBatchId((n) => n + 1);
      }
      setGeneratingRest(false);
      if (planIndexForThisRequest !== undefined) planIndexRef.current = planIndexForThisRequest + 1;
      persistLessonState(finalBlocks, 0);
      const shownBlocks = finalBlocks;
      // Theory is readable at once; a quiz or exercise is shown only after this finishes (see advanceToNext), so a question
      // is never replaced under the student's hand.
      verifyingRef.current = verifyQuizzes(shownBlocks, topicId, userSlug ?? "").then(({ blocks: verified, changed }) => {
        if (!changed || verified.length !== shownBlocks.length) return;
        if (verified.some((b, i) => b.kind !== shownBlocks[i].kind)) return;
        setBlocks((prev) => (prev === shownBlocks ? verified : prev));
        persistLessonState(verified, blockIndexRef.current);
      });
      if (parsed.length > 0) {
        clientLog(`lesson/${topicId}: parsed blocks: ${finalBlocks.length} (${finalBlocks.map((b) => b.kind).join(", ")})`, "success");
      } else {
        clientLog(`lesson/${topicId}: reply could not be parsed into blocks (text length: ${text.length}) — shown as-is`, "error");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // Not every failure is a connection problem: a reply the server discards (cut off mid-structure, or empty after
      // tool calls) arrives here too — say what happened instead of always blaming Ollama.
      const cutOff = /cut off|EMPTY reply/i.test(msg);
      setLoadError(
        cutOff
          ? "The tutor's reply came out incomplete, so it was not shown. Reload the page to try again."
          : "Could not get a reply from the tutor. Check that Ollama is running."
      );
      clientLog(`lesson/${topicId}: request error — ${msg}`, "error");
      if (previewRef.current !== null) {
        previewRef.current = null;
        setBlocks([]);
      }
    } finally {
      setLoadingBlock(false);
      setGeneratingRest(false);
    }
  }

  async function loadNext(request: LessonRequest, planIndexForThisRequest?: number, facet?: string) {
    if (!userSlug) return;
    clientLog(`lesson/${topicId}: request to the tutor — ${describeLessonRequest(request)}`);
    // Show the first step as soon as it is complete; the rest keeps streaming in the background.
    let triedLength = 0;
    const onChunk = (acc: string) => {
      if (previewRef.current !== null || acc.length - triedLength < 150) return;
      triedLength = acc.length;
      const step = previewFirstStep(acc);
      if (step?.kind !== "theory") return;
      previewRef.current = step.markdown;
      setCurrentBatchFacet(planIndexForThisRequest !== undefined ? planRef.current[planIndexForThisRequest] : undefined);
      setBlocks([step]);
      setBlockIndex(0);
      setBlockBatchId((n) => n + 1);
      setLoadingBlock(false);
      setGeneratingRest(true);
    };
    await applyLessonReply(streamChat(userSlug, request, topicId, undefined, facet, onChunk), planIndexForThisRequest);
  }

  // Restores a batch saved on the server (F5, or a topic warmed in the background): re-parses and verifies it, then
  // shows it at the saved position. The saved plan position is authoritative (advanced only when a reply was applied).
  async function restoreSavedLesson(state: { blocks: LessonBlock[]; blockIndex?: number; plan?: string[]; planIndex?: number }) {
    if (!userSlug) return;
    if (Array.isArray(state.plan) && state.plan.length > 0) {
      planRef.current = state.plan;
      planIndexRef.current = typeof state.planIndex === "number" ? state.planIndex : 0;
      // planIndex is "the NEXT facet to request", so the restored batch belongs to the facet right before it (index 0
      // means a state from before facet lessons, or the no-plan fallback: no facet to attribute it to).
      const restoredFacet = planIndexRef.current > 0 ? planRef.current[planIndexRef.current - 1] : undefined;
      setCurrentBatchFacet(restoredFacet);
      // A batch warmed in the background didn't record coverage (the student hadn't seen it) — record it now that it
      // is shown. An idempotent merge, harmless on an F5 of an already seen batch.
      if (restoredFacet) patchProgress(userSlug, [{ id: topicId, coveredAspectsAdd: [restoredFacet] }]);
    } else {
      planRef.current = [];
      planIndexRef.current = 0;
      setCurrentBatchFacet(undefined);
    }
    const reparsed = reparseSavedBlocks(state.blocks, state.blockIndex ?? 0);
    const { blocks: verified, changed: verifyChanged } = await verifyQuizzes(reparsed.blocks, topicId, userSlug);
    const shown = cleanRestoredBlocks(verified, reparsed.index);
    setBlocks(shown);
    setBlockIndex(reparsed.index);
    setBlockBatchId((n) => n + 1);
    if (reparsed.changed || verifyChanged || shown.length !== verified.length) persistLessonState(shown, reparsed.index);
    clientLog(`lesson/${topicId}: restored saved state (${state.blocks.length} blocks, position ${state.blockIndex})`, "success");
  }

  // Starts the lesson once the profile and topic are known (waiting for them matters: a revisit must not resend
  // "explain from scratch" into a thread that already has history).
  // biome-ignore lint/correctness/useExhaustiveDependencies: starts the lesson ONCE, when the profile and topic become known (startedRef guards it); the other values are read at that moment
  useEffect(() => {
    if (!userSlug || !topicLoaded || startedRef.current) return;
    startedRef.current = true;

    // Once the student's browser is on the topic's page it is no longer "not started".
    if (topic?.status === "not_started") {
      patchProgress(userSlug, [{ id: topicId, status: "in_progress" }]);
    }
    // A topic that was already completed when it was opened (marked by hand as known, or finished earlier) is being studied on
    // purpose: its status must not send the student to the next topic after the first step.
    openedCompletedRef.current = topic?.status === "completed";
    setRevision(openedCompletedRef.current);

    (async () => {
      // The facet plan (step titles only — no resume position, see /api/topic-plan) and any saved batch, in parallel.
      const [planData, data] = await Promise.all([
        fetch(`/api/topic-plan?user=${encodeURIComponent(userSlug)}&topic=${encodeURIComponent(topicId)}`)
          .then((r) => r.json())
          .catch(() => ({ plan: [] })),
        fetch(`/api/lesson-state?user=${encodeURIComponent(userSlug)}&topic=${encodeURIComponent(topicId)}`)
          .then((r) => r.json())
          .catch(() => null),
      ]);
      const planFromApi: string[] = Array.isArray(planData?.plan) ? planData.plan : [];

      if (data?.state?.blocks?.length > 0 && !openedCompletedRef.current) {
        await restoreSavedLesson(data.state);
        return;
      }

      // Nothing saved (always so after a server restart): the position comes from Excel, the source of truth.
      if (planFromApi.length > 0) {
        planRef.current = planFromApi;
        // A completed topic is shown from its first part: every part is "confirmed", and resuming would land at the end.
        planIndexRef.current = openedCompletedRef.current ? 0 : resumePlanIndex(planFromApi, topic?.confirmedAspects ?? []);
      }
      const plan = planRef.current;
      const planIndex = planIndexRef.current;
      const hasFacetToRequest = plan.length > 0 && planIndex < plan.length;

      clientLog(
        `lesson/${topicId}: page mounted (user=${userSlug}), topic status=${topic?.status ?? "not found"}` +
          (hasFacetToRequest ? `, resuming facet ${planIndex + 1}/${plan.length} ("${plan[planIndex]}")` : "")
      );
      loadNext(
        buildStartMessage({ plan, planIndex, topic: openedCompletedRef.current && topic ? { ...topic, attempts: 0 } : topic, topicId }),
        hasFacetToRequest ? planIndex : undefined,
        hasFacetToRequest ? plan[planIndex] : undefined
      );
    })();
  }, [userSlug, topicLoaded]);

  async function handleNext() {
    if (advancingRef.current || generatingRest) return;
    advancingRef.current = true;
    window.scrollTo({ top: 0 });
    try {
      await advanceToNext();
    } finally {
      advancingRef.current = false;
    }
  }

  async function advanceToNext() {
    if (blockIndex < blocks.length - 1) {
      const nextIndex = blockIndex + 1;
      if (blocks[nextIndex].kind !== "theory" && verifyingRef.current) {
        const pending = verifyingRef.current;
        setLoadingBlock(true);
        await pending.catch(() => {});
        setLoadingBlock(false);
        if (verifyingRef.current === pending) verifyingRef.current = null;
      }
      setBlockIndex(nextIndex);
      persistLessonState(blocksRef.current, nextIndex);
      return;
    }
    if (!userSlug) return;

    // The student has gone through every step that was shown. Once all the parts of the topic have been shown, this is the
    // moment to close the topic if it is done (never earlier: it used to close as soon as the last part was shown, while the
    // student was still working on it).
    if (!openedCompletedRef.current && (planRef.current.length === 0 || planIndexRef.current >= planRef.current.length)) {
      await patchProgressAndWait(userSlug, [{ id: topicId, closeIfReady: true }]);
    }

    // The local steps ran out. If the topic was completed (e.g. right after an exercise review), move to the next topic's
    // page instead of asking the model to continue a finished topic. Deliberately no spinner here: it's a quick status
    // check, and showing one on every click made even a fully prefetched step look slow.
    const progressRes = await fetch(`/api/progress?user=${encodeURIComponent(userSlug)}`);
    const progressData = (await progressRes.json()) as { progress?: TopicProgress[] };
    const current = progressData.progress?.find((p) => p.id === topicId);
    if (current?.status === "completed" && (!openedCompletedRef.current || planIndexRef.current >= planRef.current.length)) {
      const nextRes = await fetch(`/api/progress?user=${encodeURIComponent(userSlug)}&next=1`);
      const nextData = (await nextRes.json()) as { nextTopicId?: string | null };
      if (nextData.nextTopicId && nextData.nextTopicId !== topicId) {
        clientLog(`lesson/${topicId}: topic completed, moving to ${nextData.nextTopicId}`, "success");
        router.push(`/lesson/${nextData.nextTopicId}`);
        return;
      }
    }

    // While the plan has facets left, the next step is a specific facet: take it from the buffer if the prefetch already
    // started it, else request it now. A failed or interrupted buffered request falls back to a fresh one, so a facet is
    // never skipped.
    const plan = planRef.current;
    const nextPlanIndex = planIndexRef.current;
    if (plan.length > 0 && nextPlanIndex < plan.length) {
      const buffered = facetBufferRef.current.get(nextPlanIndex);
      facetBufferRef.current.delete(nextPlanIndex);
      const facet = plan[nextPlanIndex];
      const requestFresh = () =>
        streamChat(
          userSlug,
          {
            kind: "facet",
            facet,
            topicName: topic?.topic ?? topicId,
            topicId,
            earlier: plan.slice(0, nextPlanIndex),
            later: plan.slice(nextPlanIndex + 1),
          },
          topicId,
          undefined,
          facet
        );
      const promise = buffered ? buffered.promise.catch(requestFresh) : requestFresh();
      clientLog(
        buffered ? `lesson/${topicId}: using pre-generated facet "${facet}"` : `lesson/${topicId}: request to the tutor — facet "${facet}"`,
        buffered ? "success" : undefined
      );
      await applyLessonReply(promise, nextPlanIndex);
      // A prefetched facet didn't record coverage (isPrefetch in /api/chat): the student sees it only now.
      if (buffered && !openedCompletedRef.current) patchProgress(userSlug, [{ id: topicId, coveredAspectsAdd: [facet] }]);
      return;
    }

    // After the plan: the prefetched "continue" if it was started for exactly this batch, else a fresh one.
    const prefetched = nextRoundRef.current?.forBlocks === blocks ? nextRoundRef.current.promise : null;
    nextRoundRef.current = null;
    if (prefetched) {
      clientLog(`lesson/${topicId}: using pre-generated continuation`, "success");
      await applyLessonReply(prefetched.catch(() => streamChat(userSlug, { kind: "continue", plan: planRef.current }, topicId)));
    } else {
      await loadNext({ kind: "continue", plan: planRef.current });
    }
  }

  if (!userSlug) return null;

  const stepKey = `${blockBatchId}:${blockIndex}`;
  return (
    <main style={{ padding: 24, width: "100%", maxWidth: 900, margin: "0 auto" }}>
      <div style={{ textAlign: "center", minWidth: 0, marginBottom: 20 }}>
        <h1 style={{ fontSize: 24 }}>{header?.topic ?? (topic ? topic.topic : topicId)}</h1>
        {topic && <p style={{ color: "var(--muted)", fontSize: 15 }}>{header?.subtopic ?? topic.subtopic}</p>}
      </div>

      <LessonChrome
        userSlug={userSlug}
        topicId={topicId}
        language={language}
        allProgress={allProgress}
        screenContent={describeLessonBlock(currentBlock)}
        chatScope={stepKey}
        codeBuffer={currentBlock?.kind === "exercise" ? studentCode : undefined}
      />

      <LessonStep
        block={currentBlock}
        loading={loadingBlock}
        loadError={loadError}
        modelState={modelState}
        userSlug={userSlug}
        topicId={topicId}
        language={language}
        stepKey={stepKey}
        facet={currentBatchFacet}
        ready={blockReady}
        moreComing={generatingRest}
        trackProgress={!revision}
        onCodeChange={setStudentCode}
        onChecked={() => setBlockReady(true)}
        onNext={handleNext}
      />
    </main>
  );
}
