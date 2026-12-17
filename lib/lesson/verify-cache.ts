import { createHash } from "node:crypto";
import type { LessonBlock } from "@/lib/lesson-blocks";
import { shared } from "@/lib/utils/shared-state";

// The same step is sent for verification every time the lesson page opens, and a check costs ~10 helper calls. Seen live: three page
// reloads in six seconds ran three full checks of one unchanged step side by side. A running check is shared and its result kept for a while.
export interface VerifiedBatch {
  blocks: LessonBlock[];
  changed: boolean;
}

const KEEP_MS = 30 * 60_000;
const MAX_ENTRIES = 50;

interface Entry {
  result: Promise<VerifiedBatch>;
  startedAt: number;
}

const entries = shared("verified-batches", () => new Map<string, Entry>());

const keyOf = (blocks: LessonBlock[], scope: string) =>
  createHash("sha256")
    .update(JSON.stringify([scope, blocks]))
    .digest("hex");

function remember(key: string, result: Promise<VerifiedBatch>): void {
  entries.delete(key);
  entries.set(key, { result, startedAt: Date.now() });
  while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value as string);
}

// `scope`: what else the check depends on (the profile, the topic).
export function verifyOnce(blocks: LessonBlock[], scope: string, verify: () => Promise<VerifiedBatch>): Promise<VerifiedBatch> {
  const key = keyOf(blocks, scope);
  const known = entries.get(key);
  if (known && Date.now() - known.startedAt < KEEP_MS) return known.result;

  const result = verify();
  remember(key, result);
  result.then(
    // The repaired step is what gets saved and sent next time: it needs no second check.
    (verified) => verified.changed && remember(keyOf(verified.blocks, scope), Promise.resolve({ blocks: verified.blocks, changed: false })),
    () => entries.delete(key)
  );
  return result;
}
