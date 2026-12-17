import { type KeyboardEvent, type PointerEvent, useState } from "react";
import { clampPane, type PaneState, readPaneState, storePaneState } from "@/lib/utils/pane-state";

const KEY_STEP = 24;

interface Options {
  // The name its size is remembered under.
  name: string;
  initial: number;
  min: number;
  // The largest part of the container it may take.
  maxShare: number;
  // The side of the container it is attached to; dragging away from that side makes it larger.
  side: "left" | "right" | "bottom";
}

const LARGER_KEY = { left: "ArrowRight", right: "ArrowLeft", bottom: "ArrowUp" };
const SMALLER_KEY = { left: "ArrowLeft", right: "ArrowRight", bottom: "ArrowDown" };

export type ResizablePane = ReturnType<typeof useResizablePane>;

// A pane that is resized by the handle between it and its neighbour (components/experiments/Splitter.tsx) and can be hidden. Only for parts of the
// page that are not rendered on the server: the remembered size is read at once.
export function useResizablePane({ name, initial, min, maxShare, side }: Options) {
  const [state, setState] = useState<PaneState>(() => readPaneState(name, { size: initial, hidden: false }));

  function change(next: PaneState) {
    setState(next);
    storePaneState(name, next);
  }

  function sizeAt(container: DOMRect, x: number, y: number): number {
    if (side === "bottom") return clampPane(container.bottom - y, min, container.height, maxShare);
    return clampPane(side === "left" ? x - container.left : container.right - x, min, container.width, maxShare);
  }

  function startResize(e: PointerEvent<HTMLElement>) {
    const handle = e.currentTarget;
    const container = handle.parentElement?.getBoundingClientRect();
    if (!container) return;
    e.preventDefault();
    const move = (ev: globalThis.PointerEvent) => change({ size: sizeAt(container, ev.clientX, ev.clientY), hidden: false });
    const stop = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", stop);
      handle.removeEventListener("pointercancel", stop);
    };
    // The captured pointer keeps sending its moves here even over the editor.
    handle.setPointerCapture(e.pointerId);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", stop);
    handle.addEventListener("pointercancel", stop);
  }

  function resizeByKey(e: KeyboardEvent<HTMLElement>) {
    const direction = e.key === LARGER_KEY[side] ? 1 : e.key === SMALLER_KEY[side] ? -1 : 0;
    const container = e.currentTarget.parentElement?.getBoundingClientRect();
    if (!direction || !container) return;
    e.preventDefault();
    const available = side === "bottom" ? container.height : container.width;
    change({ ...state, size: clampPane(state.size + direction * KEY_STEP, min, available, maxShare) });
  }

  return { ...state, side, toggle: () => change({ ...state, hidden: !state.hidden }), startResize, resizeByKey };
}
