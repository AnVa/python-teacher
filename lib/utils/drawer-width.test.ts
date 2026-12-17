// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clampDrawerWidth, MIN_DRAWER_WIDTH, readStoredDrawerWidth, storeDrawerWidth } from "./drawer-width";

beforeEach(() => localStorage.clear());

describe("clampDrawerWidth", () => {
  it("keeps a width inside the minimum and 92% of the viewport", () => {
    expect(clampDrawerWidth(100, 1000)).toBe(MIN_DRAWER_WIDTH);
    expect(clampDrawerWidth(500.4, 1000)).toBe(500);
    expect(clampDrawerWidth(5000, 1000)).toBe(920);
  });
});

describe("stored drawer width", () => {
  it("round-trips a width per panel name", () => {
    storeDrawerWidth("chat", 400);
    expect(readStoredDrawerWidth("chat")).toBe(400);
    expect(readStoredDrawerWidth("terminal")).toBeNull();
  });

  it("ignores junk and too-small values", () => {
    localStorage.setItem("python-teacher:drawerWidth:chat", "abc");
    expect(readStoredDrawerWidth("chat")).toBeNull();
    localStorage.setItem("python-teacher:drawerWidth:chat", "10");
    expect(readStoredDrawerWidth("chat")).toBeNull();
  });

  it("survives a browser that refuses storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(readStoredDrawerWidth("chat")).toBeNull();
    expect(() => storeDrawerWidth("chat", 400)).not.toThrow();
    vi.restoreAllMocks();
  });
});
