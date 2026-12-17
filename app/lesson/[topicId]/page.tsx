"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import LessonChrome from "@/components/lesson/LessonChrome";
import LessonStep from "@/components/lesson/LessonStep";
import { useLessonPrefetch } from "@/hooks/useLessonPrefetch";
import { useLessonSession } from "@/hooks/useLessonSession";
import { useModelStatus } from "@/hooks/useModelStatus";
import { describeLessonRequest, type LessonRequest } from "@/lib/langchain/prompts/lesson";
import {
  blocksFromReply,
  facetRequest,
  fetchPlanAndSavedLesson,
  nextTopicIfCompleted,
  replyErrorMessage,
  type SavedLesson,
  saveLessonOnServer,
} from "@/lib/lesson/flow";
import { streamChat, verifyQuizzes } from "@/lib/lesson/requests";
import { cleanRestoredBlocks, reparseSavedBlocks } from "@/lib/lesson/restore";
import { buildStartMessage, resumePlanIndex } from "@/lib/lesson/start-message";
import { describeLessonBlock, followFirstStep, type LessonBlock } from "@/lib/lesson-blocks";
import { clientLog } from "@/lib/logging/client-log";
import { patchProgress, patchProgressAndWait } from "@/lib/utils/progress-api";

const NO_BLOCKS: LessonBlock[] = [];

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
  // The first step is on screen (preview), growing paragraph by paragraph, while the model is still writing the reply.
  const [generatingRest, setGeneratingRest] = useState(false);
  const previewingRef = useRef(false);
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
    // A preview is not a batch yet: preparing the step after it would request the part that is being written right now.
    blocks: generatingRest ? NO_BLOCKS : blocks,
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
    saveLessonOnServer(userSlug, topicId, nextBlocks, nextIndex, planRef.current, planIndexRef.current);
  }

  // Applies a (possibly still running) model reply as the next batch. Shared by loadNext() (a visible request) and
  // advanceToNext() (consuming a prefetched reply). `planIndexForThisRequest` is set only when the reply was requested
  // FOR a specific facet: planIndexRef then moves past it. Left undefined for the generic "continue" step.
  async function applyLessonReply(promise: Promise<string>, planIndexForThisRequest?: number) {
    setLoadingBlock(true);
    setLoadError(null);
    try {
      const text = await promise;
      const { blocks: finalBlocks, parsed } = blocksFromReply(text);
      // Shown right away. The checks (example runs, quiz answers, repairs) run in the background and replace the batch
      // only if they changed something AND the structure is the same — so the screen never jumps.
      setCurrentBatchFacet(planIndexForThisRequest !== undefined ? planRef.current[planIndexForThisRequest] : undefined);
      const previewed = previewingRef.current;
      previewingRef.current = false;
      setBlocks(finalBlocks);
      // The preview is the beginning of the same first step: keep its identity so the screen doesn't remount or jump.
      if (!previewed || finalBlocks[0]?.kind !== "theory") {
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
      if (parsed) {
        clientLog(`lesson/${topicId}: parsed blocks: ${finalBlocks.length} (${finalBlocks.map((b) => b.kind).join(", ")})`, "success");
      } else {
        clientLog(`lesson/${topicId}: reply could not be parsed into blocks (text length: ${text.length}) — shown as-is`, "error");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setLoadError(replyErrorMessage(msg));
      clientLog(`lesson/${topicId}: request error — ${msg}`, "error");
      if (previewingRef.current) {
        previewingRef.current = false;
        setBlocks([]);
      }
    } finally {
      setLoadingBlock(false);
      setGeneratingRest(false);
    }
  }

  // The theory of the reply being written, as far as it is finished.
  function showPreview(markdown: string, planIndexForThisRequest?: number) {
    setBlocks([{ kind: "theory", markdown }]);
    if (previewingRef.current) return;
    previewingRef.current = true;
    setCurrentBatchFacet(planIndexForThisRequest !== undefined ? planRef.current[planIndexForThisRequest] : undefined);
    setBlockIndex(0);
    setBlockBatchId((n) => n + 1);
    setLoadingBlock(false);
    setGeneratingRest(true);
  }

  async function loadNext(request: LessonRequest, planIndexForThisRequest?: number, facet?: string) {
    if (!userSlug) return;
    clientLog(`lesson/${topicId}: request to the tutor — ${describeLessonRequest(request)}`);
    const onChunk = followFirstStep((markdown) => showPreview(markdown, planIndexForThisRequest));
    await applyLessonReply(streamChat(userSlug, request, topicId, undefined, facet, onChunk), planIndexForThisRequest);
  }

  // Restores a batch saved on the server (F5, or a topic warmed in the background): re-parses and verifies it, then
  // shows it at the saved position. The saved plan position is authoritative (advanced only when a reply was applied).
  async function restoreSavedLesson(state: SavedLesson) {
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
      const { plan: planFromApi, saved } = await fetchPlanAndSavedLesson(userSlug, topicId);
      if (saved && !openedCompletedRef.current) {
        await restoreSavedLesson(saved);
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

  // The next facet of the plan: taken from the buffer if the prefetch already started it, else requested now. A failed or interrupted
  // buffered request falls back to a fresh one, so a facet is never skipped.
  async function requestNextFacet(user: string) {
    const plan = planRef.current;
    const index = planIndexRef.current;
    const buffered = facetBufferRef.current.get(index);
    facetBufferRef.current.delete(index);
    const facet = plan[index];
    const onChunk = followFirstStep((markdown) => showPreview(markdown, index));
    const requestFresh = () =>
      streamChat(user, facetRequest(topic?.topic ?? topicId, topicId, plan, index), topicId, undefined, facet, onChunk);
    const promise = buffered ? buffered.promise.catch(requestFresh) : requestFresh();
    clientLog(
      buffered ? `lesson/${topicId}: using pre-generated facet "${facet}"` : `lesson/${topicId}: request to the tutor — facet "${facet}"`,
      buffered ? "success" : undefined
    );
    await applyLessonReply(promise, index);
    // A prefetched facet didn't record coverage (isPrefetch in /api/chat): the student sees it only now.
    if (buffered && !openedCompletedRef.current) patchProgress(user, [{ id: topicId, coveredAspectsAdd: [facet] }]);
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

    // The local steps ran out. If the topic was completed (e.g. right after an exercise review), move to the next topic's page instead
    // of asking the model to continue a finished topic.
    if (!openedCompletedRef.current || planIndexRef.current >= planRef.current.length) {
      const nextTopicId = await nextTopicIfCompleted(userSlug, topicId);
      if (nextTopicId) {
        clientLog(`lesson/${topicId}: topic completed, moving to ${nextTopicId}`, "success");
        router.push(`/lesson/${nextTopicId}`);
        return;
      }
    }

    // While the plan has facets left, the next step is a specific facet.
    if (planRef.current.length > 0 && planIndexRef.current < planRef.current.length) {
      await requestNextFacet(userSlug);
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
    <main className="pt-lesson" style={{ width: "100%", maxWidth: 900, margin: "0 auto" }}>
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
