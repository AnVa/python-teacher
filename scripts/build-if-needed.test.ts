import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { needsBuild } from "./build-if-needed";

const BEFORE = new Date("2026-01-01");
const BUILD = new Date("2026-01-02");
const AFTER = new Date("2026-01-03");

let root: string;

function touch(file: string, time: Date): void {
  const full = path.join(root, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, "");
  fs.utimesSync(full, time, time);
  fs.utimesSync(path.dirname(full), BEFORE, BEFORE);
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "build-if-needed-"));
  touch("lib/a.ts", BEFORE);
  touch(".next/BUILD_ID", BUILD);
});
afterEach(() => fs.rmSync(root, { recursive: true }));

describe("needsBuild", () => {
  it("is false when nothing changed since the build", () => {
    expect(needsBuild(root)).toBe(false);
  });

  it("is true without a build", () => {
    fs.rmSync(path.join(root, ".next/BUILD_ID"));
    expect(needsBuild(root)).toBe(true);
  });

  it.each(["lib/b.ts", "package-lock.json", ".env.local"])("is true after a change of %s", (file) => {
    touch(file, AFTER);
    expect(needsBuild(root)).toBe(true);
  });

  it("is true after a file was deleted", () => {
    fs.rmSync(path.join(root, "lib/a.ts"));
    fs.utimesSync(path.join(root, "lib"), AFTER, AFTER);
    expect(needsBuild(root)).toBe(true);
  });

  it("ignores the students' data", () => {
    touch("data/users/x/progress.xlsx", AFTER);
    expect(needsBuild(root)).toBe(false);
  });
});
