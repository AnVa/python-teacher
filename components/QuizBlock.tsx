"use client";

import { useState } from "react";
import InlineCode from "@/components/InlineCode";
import { t } from "@/lib/i18n";
import { QUIZ_PASS_SHARE, quizScore } from "@/lib/lesson/mastery";
import { type QuizQuestionSpec, splitQuestionCode } from "@/lib/lesson-blocks";
import { patchProgress } from "@/lib/utils/progress-api";
import Markdown from "./Markdown";

interface QuizBlockProps {
  questions: QuizQuestionSpec[];
  userSlug: string;
  topicId: string;
  language: string;
  onChecked?: (correctCount: number, total: number) => void;
  // false when rendered from free chat (see LessonContent.tsx) instead of the lesson stepper — chat
  // quizzes must not touch the student's recorded progress. Defaults to true so the stepper (which never
  // passes this prop) keeps recording attempts/score exactly as before.
  trackProgress?: boolean;
  // Which facet of the topic this quiz belongs to (see the facet-by-facet flow in
  // app/lesson/[topicId]/page.tsx) — when known, Check also marks this facet in confirmedAspects (see
  // lib/excel/), a stricter companion to coveredAspects that means "actually had a task", not just
  // "explained". Undefined for a quiz from the generic post-plan continue/wrap-up phase (no single facet to
  // attribute it to) or a topic with no facet plan at all — the check still runs, it just doesn't confirm
  // any specific facet.
  facet?: string;
}

function isSelected(answer: number | number[] | undefined, optionIndex: number): boolean {
  if (answer === undefined) return false;
  return Array.isArray(answer) ? answer.includes(optionIndex) : answer === optionIndex;
}

// The selection as a list. A question can change kind while the student is answering it (the background check may turn a radio question into a
// checkbox one): an answer stored as a single number then becomes a one-item list instead of breaking the page.
const asList = (answer: number | number[] | undefined): number[] => (Array.isArray(answer) ? answer : answer === undefined ? [] : [answer]);

function isQuestionCorrect(q: QuizQuestionSpec, answer: number | number[] | undefined): boolean {
  if (q.type === "multiple") {
    // Array.prototype.sort() with no comparator sorts lexicographically (as strings) — harmless for
    // single-digit option indexes, but silently misorders (and so misgrades) a question with 10+ options
    // (e.g. [2, 10] sorts to [10, 2] as strings). A numeric comparator is correct regardless of option count.
    const correct = [...(q.correctIndexes ?? [])].sort((a, b) => a - b);
    const given = [...asList(answer)].sort((a, b) => a - b);
    return correct.length === given.length && correct.every((v, i) => v === given[i]);
  }
  return answer === q.correctIndex;
}

// What a checked quiz records. The facet counts as confirmed when the quiz was mostly right (more than half of the questions: a slip is
// not a failure; before, any attempt confirmed it). The score is computed by the server from the confirmed parts, and what was got wrong
// is kept as a note about the difficulties.
function quizProgressUpdate(
  topicId: string,
  facet: string | undefined,
  questions: QuizQuestionSpec[],
  answers: Record<number, number | number[]>,
  correctCount: number
) {
  const wrong = questions.filter((q, i) => !isQuestionCorrect(q, answers[i])).map((q) => q.question.replace(/\n[\s\S]*/, "").slice(0, 80));
  return {
    id: topicId,
    attemptsIncrement: 1,
    ...(facet ? { partScores: [{ part: facet, kind: "quiz" as const, score: quizScore(correctCount, questions.length) }] } : {}),
    ...(facet && correctCount / questions.length > QUIZ_PASS_SHARE ? { confirmedAspectsAdd: [facet] } : {}),
    ...(wrong.length > 0 ? { difficultiesAdd: `Quiz [${facet ?? "after the plan"}], wrong: ${wrong.join(" | ")}` } : {}),
  };
}

export default function QuizBlock({
  questions: incomingQuestions,
  userSlug,
  topicId,
  language,
  onChecked,
  trackProgress = true,
  facet,
}: QuizBlockProps) {
  const [answers, setAnswers] = useState<Record<number, number | number[]>>({});
  const [checked, setChecked] = useState(false);
  // The background checks may replace or change a question (a fresh one, a radio question turned into a checkbox one) while this quiz is on
  // screen. Until the student touches it they get the improved version; from the first selection the questions they are answering stay as
  // they were (the improved ones are saved for the next visit), so a question never changes under their hand.
  const [frozen, setFrozen] = useState<QuizQuestionSpec[] | null>(null);
  const questions = frozen ?? incomingQuestions;

  function toggleOption(qi: number, oi: number, multiple: boolean) {
    if (checked) return;
    setFrozen((f) => f ?? incomingQuestions);
    setAnswers((prev) => {
      if (!multiple) return { ...prev, [qi]: oi };
      const current = asList(prev[qi]);
      const next = current.includes(oi) ? current.filter((v) => v !== oi) : [...current, oi];
      return { ...prev, [qi]: next };
    });
  }

  function handleCheck() {
    setChecked(true);
    const correctCount = questions.filter((q, i) => isQuestionCorrect(q, answers[i])).length;
    onChecked?.(correctCount, questions.length);
    if (trackProgress) patchProgress(userSlug, [quizProgressUpdate(topicId, facet, questions, answers, correctCount)]);
  }

  const allAnswered = questions.every((_, i) => {
    const a = answers[i];
    return a !== undefined && (!Array.isArray(a) || a.length > 0);
  });

  return (
    // minWidth: 0 — same reason as in ExerciseBlock.tsx: without it a flex column can't shrink below the
    // intrinsic width of its widest child, pushing the quiz card wider than the page container.
    <div style={{ display: "flex", flexDirection: "column", gap: 20, minWidth: 0 }}>
      {questions.map((q, qi) => (
        <QuestionCard
          key={qi}
          q={q}
          index={qi}
          total={questions.length}
          answer={answers[qi]}
          checked={checked}
          language={language}
          onToggle={(oi) => toggleOption(qi, oi, q.type === "multiple")}
        />
      ))}

      {!checked && (
        <button
          type="button"
          className="pt-btn-primary"
          onClick={handleCheck}
          disabled={!allAnswered}
          style={{ padding: "10px 20px", alignSelf: "flex-start" }}
        >
          {t("check", language)}
        </button>
      )}
      {checked && (
        <div style={{ color: "var(--muted)", fontSize: 15 }}>
          {t("result", language)}: {questions.filter((q, i) => isQuestionCorrect(q, answers[i])).length} {t("outOf", language)}{" "}
          {questions.length}
        </div>
      )}
    </div>
  );
}

interface QuestionCardProps {
  q: QuizQuestionSpec;
  index: number;
  total: number;
  answer: number | number[] | undefined;
  checked: boolean;
  language: string;
  onToggle: (optionIndex: number) => void;
}

function optionColors(checked: boolean, isCorrectOption: boolean, selected: boolean) {
  if (checked && isCorrectOption) return { borderColor: "#16a34a", background: "#16a34a22" };
  if (checked && selected) return { borderColor: "#dc2626", background: "#dc262622" };
  return { borderColor: "var(--border-color)", background: "transparent" };
}

function QuestionCard({ q, index, total, answer, checked, language, onToggle }: QuestionCardProps) {
  const multiple = q.type === "multiple";
  const correct = checked && isQuestionCorrect(q, answer);
  const shown = splitQuestionCode(q.question, q.code);
  const correctIndexes = multiple ? (q.correctIndexes ?? []) : [q.correctIndex];
  return (
    <div className="pt-card pt-fade-in" style={{ padding: 16, minWidth: 0 }}>
      <div style={{ fontWeight: 600, marginBottom: 10 }}>
        {total > 1 ? `${index + 1}. ` : ""}
        <InlineCode text={shown.question} />
      </div>
      {multiple && <div style={{ color: "var(--muted)", fontSize: 13, marginBottom: 8 }}>{t("selectAll", language)}</div>}
      {shown.code && (
        // streaming disables RunnableCodeBlock (interactive execution) — code in a quiz must be static/read-only, not runnable:
        // otherwise a student could just run "what does this code print?" and peek at the answer.
        <div style={{ marginBottom: 10 }}>
          <Markdown markdown={`\`\`\`python\n${shown.code}\n\`\`\``} streaming />
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {q.options.map((option, oi) => {
          const selected = isSelected(answer, oi);
          const colors = optionColors(checked, correctIndexes.includes(oi), selected);
          return (
            <label
              key={oi}
              className={checked ? undefined : "pt-option"}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "8px 10px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid",
                ...colors,
                cursor: checked ? "default" : "pointer",
              }}
            >
              <input
                type={multiple ? "checkbox" : "radio"}
                name={`quiz-${index}`}
                checked={selected}
                disabled={checked}
                onChange={() => onToggle(oi)}
              />
              {/* pre-wrap: an option is often multi-line program output ("a\nb\nc") — collapsed to one line it looked identical to
                  a single-line "a b c" distractor. */}
              <OptionText option={option} />
            </label>
          );
        })}
      </div>
      {checked && (
        <div style={{ marginTop: 8, fontSize: 15 }}>
          <span style={{ color: correct ? "#16a34a" : "#dc2626", fontWeight: 600 }}>
            {correct ? t("correct", language) : t("incorrect", language)}
          </span>
          {q.explanation && (
            <span style={{ color: "var(--muted)" }}>
              {" "}
              <InlineCode text={q.explanation} />
            </span>
          )}
        </div>
      )}
    </div>
  );
}

// An option that is code (written in backticks by the model, or plainly code-like) is shown in a monospace font.
const CODE_LIKE_RE = /^\s*(?:def |class |lambda\b|import |from \S+ import |[\w.]+\(.*\)|[\w.[\]]+\s*(?:=|==|\+=)\s*\S)/;

function OptionText({ option }: { option: string }) {
  const fenced = /^`([^`]+)`$/.exec(option.trim());
  const text = fenced ? fenced[1] : option;
  const code = !!fenced || CODE_LIKE_RE.test(option);
  return (
    <span
      style={{ whiteSpace: "pre-wrap", ...(code ? { fontFamily: "var(--font-mono, ui-monospace, monospace)", fontSize: "0.92em" } : {}) }}
    >
      {text}
    </span>
  );
}
