// @vitest-environment jsdom
import { beforeEach, expect, it } from "vitest";
import { clampPane, readPaneState, storePaneState } from "./pane-state";
import { PANE_KEY_PREFIX } from "./storage";

const fallback = { size: 200, hidden: false };
beforeEach(() => localStorage.clear());

it("remembers a pane", () => {
  expect(readPaneState("chat", fallback)).toEqual(fallback);
  storePaneState("chat", { size: 300, hidden: true });
  expect(readPaneState("chat", fallback)).toEqual({ size: 300, hidden: true });
});

it.each(["{", "5", '{"size":"big","hidden":1}'])("ignores a broken record %s", (stored) => {
  localStorage.setItem(`${PANE_KEY_PREFIX}chat`, stored);
  expect(readPaneState("chat", fallback)).toEqual(fallback);
});

it("keeps room for the neighbour, but never less than the smallest size", () => {
  expect([clampPane(50, 100, 1000, 0.5), clampPane(900, 100, 1000, 0.5), clampPane(300, 100, 1000, 0.5)]).toEqual([100, 500, 300]);
});
