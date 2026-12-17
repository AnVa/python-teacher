import { DRAWER_WIDTH_KEY_PREFIX } from "./storage";

export const MIN_DRAWER_WIDTH = 280;
export const MAX_VIEWPORT_SHARE = 0.92;
export const KEY_STEP = 24;

export function clampDrawerWidth(px: number, viewportWidth: number): number {
  return Math.round(Math.min(Math.max(px, MIN_DRAWER_WIDTH), viewportWidth * MAX_VIEWPORT_SHARE));
}

export function readStoredDrawerWidth(name: string): number | null {
  try {
    const value = Number(localStorage.getItem(DRAWER_WIDTH_KEY_PREFIX + name));
    return Number.isFinite(value) && value >= MIN_DRAWER_WIDTH ? value : null;
  } catch {
    return null;
  }
}

export function storeDrawerWidth(name: string, px: number): void {
  try {
    localStorage.setItem(DRAWER_WIDTH_KEY_PREFIX + name, String(px));
  } catch {
    // not remembering is harmless
  }
}
