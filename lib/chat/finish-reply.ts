import { TRUNCATED_REPLY_MARKER } from "@/lib/chat/markers";
import { extractDraftFromReasoning, isLikelyTruncatedReply } from "@/lib/chat/reasoning-salvage";
import { getUserLanguage } from "@/lib/excel";
import { generateMissingExercise, generateMissingQuiz } from "@/lib/langchain/exercise-guard";
import { parseLessonBlocks } from "@/lib/lesson-blocks";
import { logEvent } from "@/lib/logging/activity-log";
import { dropReasoningPreamble, dropStrayFences, outsideCodeLines } from "@/lib/utils/markdown";
import type { CollectedReply } from "./reply-stream";
import type { ChatRequest } from "./request";

// What the model produced is not always a usable reply. Three repairs, in order, each judged on the finished text;
// returns the final reply text ("" = the reply is unusable and the page will request it again).
//  1. The whole answer streamed as REASONING and `content` stayed empty (a thinking/content split failure, 93 s of
//     good generation once thrown away as an "empty reply"): used as the reply if it has real lesson structure.
//  2. `content` is cut off mid-structure (an open fence, a trailing heading, or a facet reply without its quiz/exercise
//     while the reasoning has one): discarded, and TRUNCATED_REPLY_MARKER tells the client to drop what it already got.
//  3. A teaching step must have a quiz and an exercise: whatever is missing is generated from the reply and appended.
type Emit = (text: string) => void;

const hasQuizOrExercise = (text: string) => /```(quiz|exercise)\b/.test(text);

// 1. The answer leaked into the reasoning channel: used as the reply when it has the shape of a real lesson.
// Genuine reasoning in this app is terse planning prose, never markdown-structured theory with quiz JSON, so a strong structural
// signal separates "the answer leaked into the wrong channel" from ordinary long thinking.
function rescueFromReasoning(text: string, reply: CollectedReply, emit: Emit): string {
  const { fullReasoningText, repetitionDetected } = reply;
  if (repetitionDetected || text.trim() || fullReasoningText.length <= 300) return text;
  const looksLikeLessonContent =
    /```(quiz|exercise)\n/.test(fullReasoningText) || outsideCodeLines(fullReasoningText).filter((l) => /^#{1,3} /.test(l)).length >= 2;
  if (!looksLikeLessonContent) return text;
  logEvent(
    `POST /api/chat: the model's reply never left "thinking" — content was empty but the reasoning stream ` +
      `(${fullReasoningText.length} chars) has the shape of a real lesson reply (headings/quiz/exercise); using it as the reply instead of discarding it`,
    "success"
  );
  const draft = extractDraftFromReasoning(fullReasoningText);
  emit(draft);
  return draft;
}

// 2. A reply cut off mid-structure is discarded: the client is told to drop what it already got.
function discardIfCutOff(text: string, reply: CollectedReply, req: ChatRequest, emit: Emit): string {
  const missingClosingBlock = !!req.facet && !hasQuizOrExercise(text) && hasQuizOrExercise(reply.fullReasoningText);
  if (reply.repetitionDetected || !text.trim() || !(isLikelyTruncatedReply(text) || missingClosingBlock)) return text;
  logEvent(
    `POST /api/chat: reply looks cut off mid-structure (${
      missingClosingBlock ? "no closing quiz/exercise block, though reasoning has one" : "dangling heading or unclosed code fence"
    }) — discarding ${text.length} chars instead of showing a broken partial lesson`,
    "error"
  );
  emit(TRUNCATED_REPLY_MARKER);
  return "";
}

// A facet step with no explanation at all (only a quiz and an exercise, e.g. after the planning text was removed) is not a lesson
// step: discarded, and the page requests it again.
function discardIfNoExplanation(text: string, reply: CollectedReply, req: ChatRequest, emit: Emit): string {
  if (!req.isFacetExplanation || reply.repetitionDetected || !text.trim()) return text;
  const theory = parseLessonBlocks(text).reduce((n, b) => n + (b.kind === "theory" ? b.markdown.trim().length : 0), 0);
  if (theory >= 150) return text;
  logEvent(`POST /api/chat: [${req.logTag}] facet reply has no explanation (${theory} chars of theory) — discarding it`, "error");
  emit(TRUNCATED_REPLY_MARKER);
  return "";
}

// 3. A teaching step must have a quiz and an exercise: whatever is missing is generated from the reply and appended. Judged on the
// PARSED reply, the way the student sees it: a task written as plain text is promoted to an exercise there and needs no generated
// twin. A reply that closes the topic gets nothing added.
async function appendMissingBlocks(
  text: string,
  reply: CollectedReply,
  req: ChatRequest,
  requestMessage: string,
  emit: Emit
): Promise<string> {
  const teachingStep = req.isFacetExplanation || req.isLessonContinue;
  if (!teachingStep || reply.repetitionDetected || !text.trim()) return text;
  const kinds = new Set(parseLessonBlocks(text).map((b) => b.kind));
  const language = await getUserLanguage(req.user);
  let result = text;
  const append = (what: string, block: string | null) => {
    if (block) {
      result += `\n\n${block}\n`;
      emit(`\n\n${block}\n`);
    }
    logEvent(
      `POST /api/chat: [${req.logTag}] reply had no ${what} — ${block ? "generated one and appended it" : "generating one failed"}`,
      block ? "success" : "error"
    );
  };
  if (!kinds.has("exercise")) append("exercise", await generateMissingExercise(result, requestMessage, language));
  if (!kinds.has("quiz")) append("quiz", await generateMissingQuiz(result, language));
  return result;
}

export async function finishReply(reply: CollectedReply, req: ChatRequest, requestMessage: string, emit: Emit): Promise<string> {
  // A stray closing fence must not make a complete reply look cut off (see dropStrayFences).
  let text = dropReasoningPreamble(dropStrayFences(reply.fullText));
  text = rescueFromReasoning(text, reply, emit);
  text = discardIfCutOff(text, reply, req, emit);
  text = discardIfNoExplanation(text, reply, req, emit);
  return appendMissingBlocks(text, reply, req, requestMessage, emit);
}
