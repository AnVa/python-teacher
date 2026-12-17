import { type KeyboardEvent, type PointerEvent, type RefObject, useEffect, useState } from "react";
import { clampDrawerWidth, KEY_STEP, readStoredDrawerWidth, storeDrawerWidth } from "@/lib/utils/drawer-width";

// Width in pixels of a resizable drawer (null = the default width), plus the pointer and keyboard handlers of its
// resize handle. The drawer is attached to one screen edge, so dragging towards the middle widens it.
export function useDrawerResize(panelRef: RefObject<HTMLDivElement | null>, resizeKey: string | undefined, side: "left" | "right") {
  // Read after mount, so the server-rendered page and the first client render match (the default width).
  const [pixels, setPixels] = useState<number | null>(null);
  useEffect(() => {
    if (resizeKey) setPixels(readStoredDrawerWidth(resizeKey));
  }, [resizeKey]);

  const widening = side === "right" ? -1 : 1;

  function startResize(e: PointerEvent<HTMLDivElement>) {
    const panel = panelRef.current;
    if (!panel || !resizeKey) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const startX = e.clientX;
    const startWidth = panel.offsetWidth;
    let latest = startWidth;
    handle.setPointerCapture(e.pointerId);
    document.body.style.userSelect = "none";
    const move = (ev: globalThis.PointerEvent) => {
      latest = clampDrawerWidth(startWidth + widening * (ev.clientX - startX), window.innerWidth);
      setPixels(latest);
    };
    const stop = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
      document.body.style.userSelect = "";
      storeDrawerWidth(resizeKey, latest);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  }

  function resizeByKey(e: KeyboardEvent<HTMLDivElement>) {
    const panel = panelRef.current;
    if (!panel || !resizeKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    const direction = e.key === "ArrowRight" ? 1 : -1;
    const next = clampDrawerWidth(panel.offsetWidth + widening * direction * KEY_STEP, window.innerWidth);
    setPixels(next);
    storeDrawerWidth(resizeKey, next);
  }

  return { pixels, startResize, resizeByKey };
}
