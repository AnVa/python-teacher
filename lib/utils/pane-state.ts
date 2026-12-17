import { PANE_KEY_PREFIX } from "./storage";

// The size in pixels and the visibility of a side pane, remembered in the browser.
export interface PaneState {
  size: number;
  hidden: boolean;
}

export function readPaneState(name: string, fallback: PaneState): PaneState {
  try {
    const stored = JSON.parse(localStorage.getItem(PANE_KEY_PREFIX + name) ?? "null") as Partial<PaneState> | null;
    return {
      size: typeof stored?.size === "number" && Number.isFinite(stored.size) ? stored.size : fallback.size,
      hidden: typeof stored?.hidden === "boolean" ? stored.hidden : fallback.hidden,
    };
  } catch {
    return fallback;
  }
}

export function storePaneState(name: string, state: PaneState): void {
  try {
    localStorage.setItem(PANE_KEY_PREFIX + name, JSON.stringify(state));
  } catch {
    // not remembering is harmless
  }
}

// At least `min`, and at most `maxShare` of the container, so that its neighbour always keeps some room.
export const clampPane = (size: number, min: number, container: number, maxShare: number) =>
  Math.round(Math.max(min, Math.min(size, container * maxShare)));
