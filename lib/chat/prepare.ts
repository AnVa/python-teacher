import { hasAspect, readProgress, topicAspects, userSlugValid } from "@/lib/excel";
import { missingRequiredKeywords } from "@/lib/langchain/exercise-facts";
import { buildStructuredReviewMessage, type ExerciseReviewData } from "@/lib/langchain/prompts/exercise";
import { buildLessonMessage } from "@/lib/langchain/prompts/lesson";
import type { ChatRequestBody } from "./types";

// A "continue" request names the parts the student has not mastered yet: the server knows it, the model need not ask.
async function addUnconfirmedParts(body: ChatRequestBody): Promise<void> {
  const lessonRequest = body.context?.lessonRequest;
  if (lessonRequest?.kind !== "continue" || !body.user || !userSlugValid(body.user) || !body.context?.topicId) return;
  const row = (await readProgress(body.user).catch(() => [])).find((r) => r.id === body.context?.topicId);
  if (!row) return;
  lessonRequest.unconfirmed = topicAspects(row.subtopic, row.facetPlan).filter((a) => !hasAspect(row.confirmedAspects, a));
  lessonRequest.troubles = row.difficulties.split("; ").filter(Boolean).slice(-6);
}

// What the server added to a request before anything else reads it.
export interface PreparedChat {
  // Set for an exercise review: the data its prompt is written from.
  reviewData?: ExerciseReviewData;
  // Facts the app can establish itself about a submitted solution; they go into the review request and into the verdict.
  reviewMissingKeywords: string[];
}

// Prompts belong to the agent side: the client sends only data (a review, a lesson request) and its text is written
// here, replacing `message`, before the request is validated or classified. A review is written as structured data and shown as it is
// written (lib/langchain/review-stream.ts); the free-text prompt stays as the fallback for when the model's JSON cannot be read.
export async function prepareChatBody(body: ChatRequestBody | null): Promise<PreparedChat> {
  const context = body?.context;
  const review = context?.exerciseReview;
  const reviewMissingKeywords = review && context?.codeBuffer ? missingRequiredKeywords(review.task, context.codeBuffer) : [];
  const reviewData = review ? { ...review, missingKeywords: reviewMissingKeywords } : undefined;
  if (!body) return { reviewData, reviewMissingKeywords };
  if (reviewData) body.message = buildStructuredReviewMessage(reviewData);
  if (context?.lessonRequest) {
    await addUnconfirmedParts(body);
    body.message = buildLessonMessage(context.lessonRequest);
  }
  return { reviewData, reviewMissingKeywords };
}
