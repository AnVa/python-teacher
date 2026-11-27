import { logEvent } from "@/lib/activity-log";
import { appendSessionLog, hasAspect, readProgress, topicAspects, updateProgress } from "@/lib/excel";
import { judgeSolution } from "@/lib/langchain/review-verdict";
import type { ChatRequest } from "./request";
import type { ChatRequestBody } from "./types";

// After an exercise review the APP decides whether the exercise counts, not the model's prose and not the mere fact of an
// attempt (before, any attempt confirmed the part, and "completed" depended on a model calling a tool). The verdict is a
// separate structured call (lib/langchain/review-verdict.ts). A solution that is accepted confirms its part (or, for an
// exercise after the plan, every part not yet confirmed); one that is not accepted leaves a note about the difficulty. A
// solution that could not be judged is not counted either way. Everything goes through updateProgress, so the score, the
// completion rule and the file lock are the same as for every other change of progress.
export async function recordReviewOutcome(req: ChatRequest, body: ChatRequestBody, missingKeywords: string[]): Promise<boolean | null> {
  const ctx = body.context;
  if (!req.isExerciseReview || req.isFreeChat || !req.topicId || !ctx?.exerciseReview || !ctx.codeBuffer || !ctx.lastRunResult) return null;
  const verdict = await judgeSolution({ task: ctx.exerciseReview.task, code: ctx.codeBuffer, run: ctx.lastRunResult, missingKeywords });
  const where = req.facet ? `facet "${req.facet}"` : "an exercise after the plan";
  if (verdict === null) {
    logEvent(`POST /api/chat: [${req.logTag}] the exercise could not be judged — not counted (${where})`, "error");
    return null;
  }
  const passed = verdict.passed;
  try {
    if (passed) {
      let parts: string[] = req.facet ? [req.facet] : [];
      if (!req.facet) {
        const row = (await readProgress(req.user)).find((r) => r.id === req.topicId);
        if (row) parts = topicAspects(row.subtopic, row.facetPlan).filter((a) => !hasAspect(row.confirmedAspects, a));
      }
      // A judged exercise is an attempt too (before only quizzes counted, so "a quiz plus an exercise" was one attempt).
      await updateProgress(req.user, [
        {
          id: req.topicId,
          attemptsIncrement: 1,
          ...(parts.length > 0
            ? { confirmedAspectsAdd: parts, partScores: parts.map((part) => ({ part, kind: "exercise" as const, score: verdict.score })) }
            : {}),
        },
      ]);
    } else {
      await updateProgress(req.user, [
        {
          id: req.topicId,
          attemptsIncrement: 1,
          ...(req.facet ? { partScores: [{ part: req.facet, kind: "exercise" as const, score: verdict.score }] } : {}),
          difficultiesAdd: `Exercise [${req.facet ?? "after the plan"}] ${verdict.score}/10, not accepted — unmet: ${verdict.unmet.join(", ").slice(0, 160)}`,
        },
      ]);
    }
    await appendSessionLog(req.user, {
      topicId: req.topicId,
      type: "exercise",
      summary: `${req.facet ?? "Exercise after the plan"}: ${passed ? "accepted" : "not accepted"} (${verdict.score}/10)`,
      mistakes: passed ? "" : "The solution did not meet the task",
      agentNotes: "",
    });
    logEvent(
      `POST /api/chat: [${req.logTag}] exercise ${passed ? "accepted" : "not accepted"}, ${verdict.score}/10 (${where})`,
      passed ? "success" : "info"
    );
  } catch (err) {
    logEvent(
      `POST /api/chat: the outcome of an exercise could not be recorded — ${err instanceof Error ? err.message : String(err)}`,
      "error"
    );
  }
  return passed;
}
