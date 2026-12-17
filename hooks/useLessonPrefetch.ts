"use client";

import { type MutableRefObject, useEffect, useRef, useState } from "react";
import type { TopicProgress } from "@/lib/excel";
import {
  exerciseOrderingSatisfied,
  PREFETCH_ABORTED_ERROR,
  PREFETCH_ENABLED,
  streamChat,
  WITHIN_TOPIC_BUFFER_SIZE,
} from "@/lib/lesson/requests";
import type { LessonBlock } from "@/lib/lesson-blocks";
import { clientLog } from "@/lib/logging/client-log";

export type FacetBuffer = Map<number, { promise: Promise<string>; controller: AbortController }>;
export type NextRound = { forBlocks: LessonBlock[]; promise: Promise<string>; controller: AbortController };

interface Params {
  userSlug: string | null;
  topicId: string;
  topic: TopicProgress | null;
  blocks: LessonBlock[];
  blockIndex: number;
  blockReady: boolean;
  // The facet plan and the index of the NEXT facet to request, owned by the lesson page.
  planRef: MutableRefObject<string[]>;
  planIndexRef: MutableRefObject<number>;
}

// Background generation while the student reads the current step, so "Next" is instant. Three independent layers:
//  1. upcoming TOPICS — POST /api/prefetch-next warms a buffer of topics ahead (once per topic visit);
//  2. upcoming FACETS of this topic — up to WITHIN_TOPIC_BUFFER_SIZE requests, chained (one Ollama slot), each in its
//     own thread so its exercise review can never land after a later facet;
//  3. the generic "continue" step once the plan is exhausted (quiz/exercise rounds), held back until an exercise in
//     the batch has been checked, so its review message reaches the thread first.
// Everything here only STARTS requests and caches their promises; applying a result is the page's job
// (advanceToNext), so a prefetch can never swap content under the student. Disabled by NEXT_PUBLIC_PREFETCH_ENABLED —
// then the buffers stay empty and every step falls back to a fresh request.
export function useLessonPrefetch({ userSlug, topicId, topic, blocks, blockIndex, blockReady, planRef, planIndexRef }: Params) {
  const prefetchedRef = useRef(false);
  const facetBufferRef = useRef<FacetBuffer>(new Map());
  const nextRoundRef = useRef<NextRound | null>(null);
  // Bumped when a buffered facet was interrupted by a chat turn, to re-run the facet effect and request it again.
  const [bufferRetry, setBufferRetry] = useState(0);
  // Controllers of background requests whose results nobody will consume once the student leaves the page. Without
  // aborting them on unmount, they keep connections open for minutes, and the browser's per-origin limit (6 in
  // Chrome) can leave an unrelated page (the home page's /api/users) queued behind them, stuck on "Loading…".
  const backgroundControllersRef = useRef<Set<AbortController>>(new Set());

  useEffect(() => {
    const controllers = backgroundControllersRef.current;
    return () => {
      for (const controller of controllers) controller.abort();
    };
  }, []);

  // A new topic: whatever was in flight was for the old topic's plan, nobody will consume it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the topic changes: topicId is the trigger, not a value the effect reads
  useEffect(() => {
    prefetchedRef.current = false;
    nextRoundRef.current?.controller.abort();
    nextRoundRef.current = null;
    for (const entry of facetBufferRef.current.values()) entry.controller.abort();
    facetBufferRef.current = new Map();
  }, [topicId]);

  // 1. Upcoming topics. Fires once per topic visit (also for already warmed ones) — that is how the buffer is topped
  // back up as the student moves forward. Only an optimistic warm-up: a real transition always asks /api/progress.
  useEffect(() => {
    if (!PREFETCH_ENABLED || !userSlug || blocks.length === 0 || prefetchedRef.current) return;
    prefetchedRef.current = true;
    const controller = new AbortController();
    backgroundControllersRef.current.add(controller);
    fetch("/api/prefetch-next", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user: userSlug, currentTopicId: topicId }),
      signal: controller.signal,
    })
      .then((r) => r.json())
      .then((data: { ok?: boolean; results?: { id: string; warmed: boolean; reason?: string }[]; skipped?: boolean; reason?: string }) => {
        if (data?.results) {
          for (const r of data.results) {
            clientLog(
              r.warmed
                ? `lesson/${topicId}: background warm-up of topic ${r.id} completed`
                : `lesson/${topicId}: warm-up of topic ${r.id} skipped (${r.reason})`,
              r.warmed ? "success" : "info"
            );
          }
        } else if (data?.skipped) {
          clientLog(`lesson/${topicId}: warm-up of upcoming topics skipped (${data.reason})`);
        }
      })
      .catch(() => {})
      .finally(() => backgroundControllersRef.current.delete(controller));
  }, [userSlug, blocks.length, topicId]);

  // 3. The generic "continue" step, after the plan. While facets remain, the facet buffer below owns prefetching.
  useEffect(() => {
    if (!PREFETCH_ENABLED || !userSlug || blocks.length === 0) return;
    if (planRef.current.length > 0 && planIndexRef.current < planRef.current.length) return;
    if (nextRoundRef.current?.forBlocks === blocks) return;
    if (!exerciseOrderingSatisfied(blocks, blockIndex, blockReady)) return;
    const controller = new AbortController();
    backgroundControllersRef.current.add(controller);
    const promise = streamChat(userSlug, { kind: "continue", plan: planRef.current }, topicId, controller.signal);
    nextRoundRef.current = { forBlocks: blocks, promise, controller };
    // A rejection is handled when the page awaits this promise; this only prevents an "unhandled rejection" warning.
    promise.catch(() => {}).finally(() => backgroundControllersRef.current.delete(controller));
  }, [userSlug, blockReady, blockIndex, blocks, topicId, planRef, planIndexRef]);

  // 2. Upcoming facets. No exercise-ordering gate: each facet has its own thread, so a prefetched facet can't land
  // before the current facet's exercise review.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-runs when the buffer changes or an interrupted facet must be requested again (bufferRetry)
  useEffect(() => {
    if (!PREFETCH_ENABLED || !userSlug || blocks.length === 0) return;
    const plan = planRef.current;
    if (plan.length === 0 || planIndexRef.current >= plan.length) return;

    const topicName = topic?.topic ?? topicId;
    for (let offset = 0; offset < WITHIN_TOPIC_BUFFER_SIZE; offset++) {
      const idx = planIndexRef.current + offset;
      if (idx >= plan.length || facetBufferRef.current.has(idx)) continue;
      const controller = new AbortController();
      backgroundControllersRef.current.add(controller);
      // Chained, not parallel: concurrent runs would split the single local Ollama slot and delay the facet needed
      // first, and would fork the thread. Facet idx+1 starts only once facet idx's reply has settled.
      const previous = facetBufferRef.current.get(idx - 1)?.promise;
      const facet = plan[idx];
      const promise = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(() =>
        controller.signal.aborted
          ? Promise.reject(new DOMException("Aborted", "AbortError"))
          : streamChat(
              userSlug,
              { kind: "facet", facet, topicName, topicId, earlier: plan.slice(0, idx), later: plan.slice(idx + 1) },
              topicId,
              controller.signal,
              facet
            )
      );
      facetBufferRef.current.set(idx, { promise, controller });
      promise
        .catch((err: unknown) => {
          // Interrupted by a chat turn: drop it and re-run this effect so the facet is requested again (the server
          // holds the new request until the chat finishes). Any other failure stays in place: the page falls back
          // to a fresh request when it consumes the entry.
          if (err instanceof Error && err.name === PREFETCH_ABORTED_ERROR && facetBufferRef.current.get(idx)?.promise === promise) {
            facetBufferRef.current.delete(idx);
            setBufferRetry((n) => n + 1);
          }
        })
        .finally(() => backgroundControllersRef.current.delete(controller));
    }
  }, [userSlug, blockReady, blockIndex, blocks, topicId, topic, bufferRetry, planRef, planIndexRef]);

  return { nextRoundRef, facetBufferRef };
}
