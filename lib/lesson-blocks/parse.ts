import { dedentFences, dropLeakedToolCalls, dropReasoningPreamble, dropStrayFences } from "@/lib/utils/markdown";
// Parses the agent's markdown reply into a sequence of lesson blocks: theory / quiz / coding exercise.
// The format we ask the model to use (see the system prompt in lib/langchain/agent.ts):
//   ```quiz\n{"question": "...", "options": [...], "correctIndex": 0, "explanation": "..."}\n```
//   (for a quiz with multiple correct answers: "type": "multiple", "correctIndexes": [0,2])
//   ```exercise\n{"instructions": "...", "starterCode": "..."}\n```
// Several consecutive ```quiz blocks (with no text between them) are merged into one quiz block with a
// list of questions.

import {
  dropDuplicateTaskText,
  dropTrailingAnswerChatter,
  mergeLeadInLabels,
  moveDanglingHeadings,
  stripTrailingMenuParagraph,
} from "./cleanup";
import { parseExerciseJson } from "./exercise-spec";
import { parseBlockJson } from "./json-repair";
import { promoteLostInteractiveBlocks } from "./lost-blocks";
import { fixHashOutputLines } from "./output";
import { isQuizQuestionSpec, parseMultipleQuizQuestions } from "./quiz-spec";
import { splitTheoryIntoSections } from "./sections";
import type { LessonBlock, QuizQuestionSpec } from "./types";

// The closing ``` is intentionally optional (falls back to end-of-string) — a real observed case: the
// model's reply broke off mid-JSON straight into leaked tool-call XML (see parseTruncatedBeforeLeak above)
// and never got around to writing a closing fence at all, not even the mangled kind that regex could
// still find. Without this, such a reply never matches FENCE_RE in the first place, so the JSON-repair
// functions above never run on it and the whole thing (JSON + leaked tags) falls through as raw theory
// text, exactly reproducing the broken-looking exercise card seen in production. Safe for the normal case:
// the lazy `[\s\S]*?` still stops at the first real closing ``` when one exists, so already-well-formed
// replies are matched exactly as before.
// The closing fence must start a line: the JSON's own strings can contain "```python\n..." (an instructions text
// quoting a call example, seen live) which would otherwise end the block early and leave unparsable JSON.
export const FENCE_RE = /```(quiz|exercise)\n([\s\S]*?)(?:(?<=\n)```|$)/g;

export function parseLessonBlocks(rawMarkdown: string): LessonBlock[] {
  // Fences indented inside list items are lifted first, so examples keep their real indentation (see dedentFences).
  const markdown = fixHashOutputLines(dedentFences(dropStrayFences(dropReasoningPreamble(dropLeakedToolCalls(rawMarkdown)))));
  const blocks: LessonBlock[] = [];
  let lastIndex = 0;

  const flushText = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    for (const section of splitTheoryIntoSections(trimmed)) {
      if (section) blocks.push({ kind: "theory", markdown: section });
    }
  };

  let match: RegExpExecArray | null;
  FENCE_RE.lastIndex = 0;
  // biome-ignore lint/suspicious/noAssignInExpressions: the standard RegExp.exec loop
  while ((match = FENCE_RE.exec(markdown))) {
    const [full, type, body] = match;
    const textBefore = markdown.slice(lastIndex, match.index);
    lastIndex = match.index + full.length;
    const hasTextBefore = textBefore.trim().length > 0;

    if (type === "quiz") {
      // Try the "several questions crammed into one fence" case first (see parseMultipleQuizQuestions) —
      // it deliberately returns null for the normal 0-or-1-object case, falling through to the single-
      // object path exactly as before.
      let questions: QuizQuestionSpec[] | null = parseMultipleQuizQuestions(body);
      if (!questions) {
        const obj = parseBlockJson(body);
        if (isQuizQuestionSpec(obj)) questions = [obj];
      }

      if (!questions) {
        flushText(textBefore + full);
        continue;
      }

      flushText(textBefore);
      const prevBlock = blocks[blocks.length - 1];
      if (!hasTextBefore && prevBlock?.kind === "quiz") {
        prevBlock.questions.push(...questions);
      } else {
        blocks.push({ kind: "quiz", questions });
      }
    } else {
      flushText(textBefore);
      const parsed = parseExerciseJson(body);
      if (parsed) {
        blocks.push({ kind: "exercise", spec: parsed });
      } else {
        blocks.push({ kind: "theory", markdown: full });
      }
    }
  }

  flushText(markdown.slice(lastIndex));
  const cleaned = stripTrailingMenuParagraph(
    dropTrailingAnswerChatter(dropDuplicateTaskText(promoteLostInteractiveBlocks(mergeLeadInLabels(moveDanglingHeadings(blocks)))))
  );
  // The check of the theory comes before the practice: a quiz that ended up after the exercise (the server appends a
  // generated quiz at the end of the reply) is moved in front of it.
  const n = cleaned.length;
  const ordered =
    n >= 2 && cleaned[n - 1].kind === "quiz" && cleaned[n - 2].kind === "exercise"
      ? [...cleaned.slice(0, n - 2), cleaned[n - 1], cleaned[n - 2]]
      : cleaned;
  // Quizzes that end up side by side (after the moves/removals above) form one quiz screen, the same way consecutive
  // quiz fences do in the main loop — unless the second has its own intro text.
  const merged: LessonBlock[] = [];
  for (const block of ordered) {
    const prev = merged[merged.length - 1];
    if (block.kind === "quiz" && prev?.kind === "quiz" && !block.intro) {
      merged[merged.length - 1] = { ...prev, questions: [...prev.questions, ...block.questions] };
    } else merged.push(block);
  }
  return merged;
}

// A plain-text description of one lesson block, for giving the free-chat agent awareness of what the
// student is currently looking at on the stepper screen (see the "screenContent" context field in
// app/api/chat/route.ts and app/lesson/[topicId]/page.tsx) — the chat previously only knew the topicId, not
// the actual content on screen, so it couldn't reference "this example"/"this question" the student meant
// without the student re-typing it. Deliberately terse (not the full markdown/JSON) — this rides along on
// every chat request, so it shouldn't bloat the prompt the way dumping full lesson blocks elsewhere in the
// app was found to.
export function describeLessonBlock(block: LessonBlock | undefined): string {
  if (!block) return "";
  if (block.kind === "theory") return block.markdown;
  if (block.kind === "quiz") {
    const intro = block.intro ? `${block.intro}\n\n` : "";
    return (
      intro +
      block.questions
        .map((q, i) => {
          const codePart = q.code ? `\nCode:\n${q.code}` : "";
          return `Question ${i + 1}: ${q.question}${codePart}\nOptions: ${q.options.join(" | ")}`;
        })
        .join("\n\n")
    );
  }
  // exercise
  const intro = block.intro ? `${block.intro}\n\n` : "";
  const starter = block.spec.starterCode ? `\nStarter code:\n${block.spec.starterCode}` : "";
  return `${intro}Exercise: ${block.spec.instructions}${starter}`;
}
