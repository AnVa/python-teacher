import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SOURCE_FOLDERS = ["app", "components", "hooks", "lib"];
const { scripts } = JSON.parse(fs.readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };

const sourceFiles = SOURCE_FOLDERS.flatMap((folder) =>
  fs
    .readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
    .map((name) => path.join(folder, name))
);

describe("the promises of the README: offline and without telemetry", () => {
  it("switches off the telemetry of Next.js in every script that would send it", () => {
    const sending = Object.values(scripts).filter((script) => /next (dev|build)/.test(script));
    expect(sending.length).toBeGreaterThan(0);
    for (const script of sending) expect(script).toContain("NEXT_TELEMETRY_DISABLED=1");
  });

  it("does not download fonts during a build", () => {
    const downloading = sourceFiles.filter((file) => /from "next\/font\/google"/.test(fs.readFileSync(file, "utf8")));
    expect(downloading).toEqual([]);
  });
});
