// Runs before `npm run start`: builds the app when there is no build yet or something it is made from changed since. An unchanged app
// starts at once.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// .env files count too: NEXT_PUBLIC_ values are written into the build.
const SOURCES = [
  "app",
  "components",
  "hooks",
  "lib",
  "public",
  "scripts",
  "instrumentation.ts",
  "next.config.ts",
  "proxy.ts",
  "postcss.config.mjs",
  "tsconfig.json",
  "package.json",
  "package-lock.json",
  ".env",
  ".env.local",
];

// The folder's own time counts as well: it changes when a file is deleted or renamed.
function newestChange(target: string): number {
  const stat = fs.statSync(target, { throwIfNoEntry: false });
  if (!stat) return 0;
  if (!stat.isDirectory()) return stat.mtimeMs;
  return fs.readdirSync(target).reduce((newest, name) => Math.max(newest, newestChange(path.join(target, name))), stat.mtimeMs);
}

export function needsBuild(root: string): boolean {
  const build = fs.statSync(path.join(root, ".next", "BUILD_ID"), { throwIfNoEntry: false });
  if (!build) return true;
  return SOURCES.some((source) => newestChange(path.join(root, source)) > build.mtimeMs);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href && needsBuild(process.cwd())) {
  console.log("Building the app (only after an update or a change of settings)...");
  process.exitCode = spawnSync("npm run build", { stdio: "inherit", shell: true }).status ?? 1;
}
