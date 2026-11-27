"use client";

import { useEffect, useState } from "react";

export type ModelState = "ready" | "loading" | "down";

// Model availability for the lesson page's waiting spinner. On mount it asks the server to preload the model (a
// no-op when it's already in memory), so loading overlaps with the page's own setup. While `active` (a reply is
// being waited for) it polls /api/model-status every 2s: "loading" — Ollama unloaded the model after idling
// (OLLAMA_KEEP_ALIVE) and is loading it back, which is why the wait is long; "down" — Ollama isn't reachable.
export function useModelStatus(active: boolean): ModelState {
  const [state, setState] = useState<ModelState>("ready");

  useEffect(() => {
    fetch("/api/model-status", { method: "POST" }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch("/api/model-status");
        const data = (await res.json()) as { loaded: boolean; ollamaDown: boolean };
        if (!cancelled) setState(data.ollamaDown ? "down" : data.loaded ? "ready" : "loading");
      } catch {
        // transient — keep the last known state
      }
    };
    poll();
    const timer = setInterval(poll, 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [active]);

  return state;
}
