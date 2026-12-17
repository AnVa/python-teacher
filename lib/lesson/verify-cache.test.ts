import { describe, expect, it, vi } from "vitest";
import type { LessonBlock } from "@/lib/lesson-blocks";
import { type VerifiedBatch, verifyOnce } from "./verify-cache";

const theory = (markdown: string): LessonBlock[] => [{ kind: "theory", markdown }];

describe("verifyOnce", () => {
  it("shares a running check and keeps its result", async () => {
    const verify = vi.fn(async (): Promise<VerifiedBatch> => ({ blocks: theory("a"), changed: false }));
    await Promise.all([verifyOnce(theory("a"), "ann", verify), verifyOnce(theory("a"), "ann", verify)]);
    await verifyOnce(theory("a"), "ann", verify);
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it("does not check its own repaired result again", async () => {
    const verify = vi.fn(async (): Promise<VerifiedBatch> => ({ blocks: theory("fixed"), changed: true }));
    await verifyOnce(theory("broken"), "ann", verify);
    expect(await verifyOnce(theory("fixed"), "ann", verify)).toEqual({ blocks: theory("fixed"), changed: false });
    expect(verify).toHaveBeenCalledTimes(1);
  });

  it("checks other content, and the same content for another profile", async () => {
    const verify = vi.fn(async (): Promise<VerifiedBatch> => ({ blocks: [], changed: false }));
    await verifyOnce(theory("c"), "ann", verify);
    await verifyOnce(theory("c"), "bob", verify);
    await verifyOnce(theory("d"), "ann", verify);
    expect(verify).toHaveBeenCalledTimes(3);
  });

  it("tries again after a failure", async () => {
    const verify = vi.fn().mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({ blocks: [], changed: false });
    await expect(verifyOnce(theory("e"), "ann", verify)).rejects.toThrow("down");
    await expect(verifyOnce(theory("e"), "ann", verify)).resolves.toEqual({ blocks: [], changed: false });
  });

  it("checks again when the result is old", async () => {
    vi.useFakeTimers();
    const verify = vi.fn(async (): Promise<VerifiedBatch> => ({ blocks: [], changed: false }));
    await verifyOnce(theory("f"), "ann", verify);
    vi.advanceTimersByTime(31 * 60_000);
    await verifyOnce(theory("f"), "ann", verify);
    expect(verify).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
