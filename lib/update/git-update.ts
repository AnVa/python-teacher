import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { logEvent } from "@/lib/logging/activity-log";
import { shared } from "@/lib/utils/shared-state";

// Updating the app from its git repository: one check per server start, and a fast-forward when the student asks for it. A copy with its own commits,
// without a remote branch or without git is never offered an update.

export type UpdateStatus = "none" | "available" | "restart-needed";
export type UpdateResult = { ok: true } | { ok: false; error: string };

const GIT_TIMEOUT_MS = 30_000;
const INSTALL_TIMEOUT_MS = 10 * 60_000;
const MAX_ERROR_LENGTH = 300;
// Nobody is there to answer a question for a password or a host key: git must fail instead of waiting.
const NO_PROMPTS = { GIT_TERMINAL_PROMPT: "0", GIT_SSH_COMMAND: "ssh -o BatchMode=yes" };

const run = promisify(execFile);
const state = shared("app-update", () => ({
  check: null as Promise<boolean> | null,
  update: null as Promise<UpdateResult> | null,
  restartNeeded: false,
}));

async function git(...args: string[]): Promise<string> {
  const { stdout } = await run("git", args, { cwd: process.cwd(), timeout: GIT_TIMEOUT_MS, env: { ...process.env, ...NO_PROMPTS } });
  return stdout.trim();
}

async function findNewVersion(): Promise<boolean> {
  try {
    await git("fetch", "--quiet");
    const [ahead, behind] = (await git("rev-list", "--left-right", "--count", "HEAD...@{upstream}")).split(/\s+/).map(Number);
    if (behind > 0) logEvent(`update: ${behind} new commits${ahead > 0 ? `, not offered: this copy has ${ahead} commits of its own` : ""}`);
    return ahead === 0 && behind > 0;
  } catch {
    return false; // offline, no git, or no remote branch
  }
}

export async function updateStatus(): Promise<UpdateStatus> {
  if (state.restartNeeded) return "restart-needed";
  state.check ??= findNewVersion();
  return (await state.check) ? "available" : "none";
}

// The server runs with NODE_ENV=production, where npm would remove the development packages that the next start needs to build the app.
async function installPackages(): Promise<void> {
  await run("npm", ["install", "--include=dev"], { cwd: process.cwd(), timeout: INSTALL_TIMEOUT_MS, shell: process.platform === "win32" });
}

async function pullAndInstall(): Promise<UpdateResult> {
  let merged = false;
  try {
    const before = await git("rev-parse", "HEAD");
    await git("merge", "--ff-only", "@{upstream}");
    merged = true;
    state.restartNeeded = true;
    if (await git("diff", "--name-only", before, "HEAD", "--", "package-lock.json")) await installPackages();
    logEvent("update: the app was updated, it must be restarted", "success");
    return { ok: true };
  } catch (err) {
    const { stderr, message } = err as Error & { stderr?: string };
    const reason = (stderr?.trim() || message).slice(0, MAX_ERROR_LENGTH);
    logEvent(`update failed: ${reason}`, "error");
    const error = merged ? `The new version was downloaded, but its packages were not installed. Run "npm install".\n\n${reason}` : reason;
    return { ok: false, error };
  }
}

// A second click while an update runs waits for the same one.
export function applyUpdate(): Promise<UpdateResult> {
  state.update ??= pullAndInstall().finally(() => {
    state.update = null;
  });
  return state.update;
}
