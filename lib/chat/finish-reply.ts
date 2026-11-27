import { logEvent } from "@/lib/activity-log";
import { TRUNCATED_REPLY_MARKER } from "@/lib/chat-markers";
import { getUserLanguage } from "@/lib/excel";
import { generateMissingExercise, generateMissingQuiz } from "@/lib/langchain/exercise-guard";
import { parseLessonBlocks } from "@/lib/lesson-blocks";
import { extractDraftFromReasoning, isLikelyTruncatedReply } from "@/lib/reasoning-salvage";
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
export async function finishReply(
  reply: CollectedReply,
  req: ChatRequest,
  requestMessage: string,
  emit: (text: string) => void
): Promise<string> {
  let { fullText } = reply;
  // A stray closing fence must not make a complete reply look cut off (see dropStrayFences).
  fullText = dropReasoningPreamble(dropStrayFences(fullText));
  const { fullReasoningText, repetitionDetected } = reply;
  const { facet, logTag } = req;

  if (!repetitionDetected && !fullText.trim() && fullReasoningText.length > 300) {
    // Genuine reasoning in this app is terse planning prose, never markdown-structured theory with quiz JSON, so a
    // strong structural signal separates "the answer leaked into the wrong channel" from ordinary long thinking.
    const looksLikeLessonContent =
      /```(quiz|exercise)\n/.test(fullReasoningText) || outsideCodeLines(fullReasoningText).filter((l) => /^#{1,3} /.test(l)).length >= 2;
    if (looksLikeLessonContent) {
      logEvent(
        `POST /api/chat: the model's reply never left "thinking" — content was empty but the reasoning stream ` +
          `(${fullReasoningText.length} chars) has the shape of a real lesson reply (headings/quiz/exercise); using it as the reply instead of discarding it`,
        "success"
      );
      fullText = extractDraftFromReasoning(fullReasoningText);
      emit(fullText);
    }
  }

  const missingClosingBlock = !!facet && !/```(quiz|exercise)\b/.test(fullText) && /```(quiz|exercise)\b/.test(fullReasoningText);
  if (!repetitionDetected && fullText.trim() && (isLikelyTruncatedReply(fullText) || missingClosingBlock)) {
    logEvent(
      `POST /api/chat: reply looks cut off mid-structure (${
        missingClosingBlock ? "no closing quiz/exercise block, though reasoning has one" : "dangling heading or unclosed code fence"
      }) — discarding ${fullText.length} chars instead of showing a broken partial lesson`,
      "error"
    );
    fullText = "";
    emit(TRUNCATED_REPLY_MARKER);
  }

  // A facet step with no explanation at all (only a quiz and an exercise, e.g. after the planning text was removed) is not a
  // lesson step: discarded, and the page requests it again.
  if (req.isFacetExplanation && !repetitionDetected && fullText.trim()) {
    const theory = parseLessonBlocks(fullText).reduce((n, b) => n + (b.kind === "theory" ? b.markdown.trim().length : 0), 0);
    if (theory < 150) {
      logEvent(`POST /api/chat: [${logTag}] facet reply has no explanation (${theory} chars of theory) — discarding it`, "error");
      fullText = "";
      emit(TRUNCATED_REPLY_MARKER);
    }
  }

  // Judged on the PARSED reply, the way the student sees it: a task written as plain text is promoted to an exercise
  // there and needs no generated twin. A reply that closes the topic gets nothing added.
  const teachingStep = req.isFacetExplanation || req.isLessonContinue;
  if (teachingStep && !repetitionDetected && fullText.trim()) {
    const kinds = new Set(parseLessonBlocks(fullText).map((b) => b.kind));
    const language = await getUserLanguage(req.user);
    const append = (block: string) => {
      const addition = `\n\n${block}\n`;
      fullText += addition;
      emit(addition);
    };
    if (!kinds.has("exercise")) {
      const block = await generateMissingExercise(fullText, requestMessage, language);
      if (block) append(block);
      logEvent(
        `POST /api/chat: [${logTag}] reply had no exercise — ${block ? "generated one and appended it" : "generating one failed"}`,
        block ? "success" : "error"
      );
    }
    if (!kinds.has("quiz")) {
      const block = await generateMissingQuiz(fullText, language);
      if (block) append(block);
      logEvent(
        `POST /api/chat: [${logTag}] reply had no quiz — ${block ? "generated one and appended it" : "generating one failed"}`,
        block ? "success" : "error"
      );
    }
  }
  return fullText;
}
