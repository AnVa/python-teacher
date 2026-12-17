import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import packageJson from "../package.json";

describe("the warning about LAN mode", () => {
  it("is printed in red", () => {
    const { stderr, status } = spawnSync(process.execPath, ["scripts/warn-lan.mjs"], { encoding: "utf-8" });
    expect(status).toBe(0);
    expect(stderr).toContain("\x1b[1;31mWARNING: LAN mode.");
  });

  it("comes last before either LAN command starts the app, and not before the local ones", () => {
    const scripts: Record<string, string> = packageJson.scripts;
    expect(scripts["predev:lan"]).toMatch(/node scripts\/warn-lan\.mjs$/);
    expect(scripts["prestart:lan"]).toMatch(/node scripts\/warn-lan\.mjs$/);
    expect(scripts.predev + scripts.prestart).not.toContain("warn-lan");
  });
});
