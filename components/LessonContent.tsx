"use client";

import { memo, useMemo } from "react";
import {
  dropBlankQuizOptions,
  isQuizQuestionSpec,
  normalizeSingleQuotedJsonStrings,
  parseExerciseJson,
  parseMultipleQuizQuestions,
} from "@/lib/lesson-blocks";
import ExerciseBlock from "./ExerciseBlock";
import Markdown, { type FenceRenderer } from "./Markdown";
import Quiz, { type QuizSpec } from "./Quiz";
import QuizBlock from "./QuizBlock";

function isQuizSpec(value: unknown): value is QuizSpec {
  if (!value || typeof value !== "object") return false;
  if (!dropBlankQuizOptions(value)) return false;
  const v = value as Record<string, unknown>;
  return typeof v.question === "string" && Array.isArray(v.options) && v.options.length >= 2 && typeof v.correctIndex === "number";
}

interface LessonContentProps {
  markdown: string;
  userSlug?: string;
  topicId?: string;
  language?: string;
  // See Markdown: code is shown statically while text is still streaming.
  streaming?: boolean;
  runnable?: boolean | "experiments";
}

interface Embedding {
  userSlug?: string;
  topicId?: string;
  language?: string;
}

// trackProgress={false} on everything embedded here: a quiz or an exercise reached via this free-chat/live-render path is for
// exploring/checking understanding, not the graded stepper flow — it must not touch the student's recorded attempts/score/status
// (explicit requirement, not just a nice-to-have).
function quizFromFence(raw: string, { userSlug, topicId, language }: Embedding) {
  // Same repair as the main lesson-stepper parser (lib/lesson-blocks/) — a quiz reaching this free-chat/live-render path can have the
  // exact same Python-single-quote-literal slip (e.g. an "options" entry like '"Hi"' demonstrating a double-quoted Python string),
  // which plain JSON.parse rejects. See docs/DECISIONS.md for the real production case this fixes.
  let single: unknown;
  try {
    single = JSON.parse(normalizeSingleQuotedJsonStrings(raw));
  } catch {
    single = undefined;
  }
  // The plain radio-button <Quiz> widget only supports the simple single-answer shape (isQuizSpec: a bare correctIndex). For anything it
  // can't handle, fall back to QuizBlock (the same component the lesson stepper uses for BOTH shapes, with one shared "Check" button):
  // a single "type: multiple" question, and several questions crammed into one fence (JSON.parse throws outright there).
  if (single !== undefined && isQuizSpec(single)) {
    return <Quiz spec={single} userSlug={userSlug} topicId={topicId} language={language} trackProgress={false} />;
  }
  if (!userSlug || !topicId) return null;
  const questions = single === undefined ? parseMultipleQuizQuestions(raw) : isQuizQuestionSpec(single) ? [single] : null;
  if (!questions) return null;
  return <QuizBlock questions={questions} userSlug={userSlug} topicId={topicId} language={language ?? "English"} trackProgress={false} />;
}

// The lesson stepper parses ```exercise into its own dedicated step before this component ever sees it — but the tutor uses the SAME
// system prompt for free chat, and can just as easily write an ```exercise block there too (a real reported case — see
// docs/DECISIONS.md). Reuses parseExerciseJson() (the same repair chain the stepper uses) and the real ExerciseBlock component, so the
// exercise is fully interactive (editor, Check, code review) in the chat too. Without a user and topic, or when the JSON doesn't
// parse, the block stays plain code.
function exerciseFromFence(raw: string, { userSlug, topicId, language }: Embedding) {
  if (!userSlug || !topicId) return null;
  const spec = parseExerciseJson(raw);
  return spec ? <ExerciseBlock spec={spec} userSlug={userSlug} topicId={topicId} language={language} trackProgress={false} /> : null;
}

// Memoized for the same reason as Markdown: all props are primitives, so the shallow comparison is the right equality check.
function LessonContent({ markdown, userSlug, topicId, language, streaming, runnable = true }: LessonContentProps) {
  const renderFence = useMemo<FenceRenderer>(
    () =>
      ({ className, raw }) => {
        if (/language-quiz/.test(className)) return quizFromFence(raw, { userSlug, topicId, language });
        if (/language-exercise/.test(className)) return exerciseFromFence(raw, { userSlug, topicId, language });
        return null;
      },
    [userSlug, topicId, language]
  );
  return <Markdown markdown={markdown} language={language} streaming={streaming} runnable={runnable} renderFence={renderFence} />;
}

export default memo(LessonContent);
