"use client";

import { useState } from "react";
import InlineCode from "@/components/InlineCode";
import { t } from "@/lib/i18n";
import { patchProgress } from "@/lib/utils/progress-api";
import LessonContent from "./LessonContent";

export interface QuizSpec {
  question: string;
  // See QuizQuestionSpec in lib/lesson-blocks/ — the same field, for "what does this code print?" questions.
  code?: string;
  options: string[];
  correctIndex: number;
  explanation?: string;
}

interface QuizProps {
  spec: QuizSpec;
  userSlug?: string;
  topicId?: string;
  language?: string;
  // false when this quiz is rendered from free chat (see LessonContent.tsx) rather than the lesson
  // stepper — a chat quiz is for exploring/checking understanding and must NOT touch the student's
  // recorded progress (attempts/status). Defaults to true so every
  // existing stepper call site (which doesn't pass this prop) keeps recording attempts exactly as before.
  trackProgress?: boolean;
}

export default function Quiz({ spec, userSlug, topicId, language = "English", trackProgress = true }: QuizProps) {
  const [selected, setSelected] = useState<number | null>(null);

  const isCorrect = selected !== null && selected === spec.correctIndex;

  function handleSelect(i: number) {
    setSelected(i);
    // The attempt is recorded by the app as soon as the student answers.
    if (trackProgress && userSlug && topicId) {
      patchProgress(userSlug, [{ id: topicId, attemptsIncrement: 1 }]);
    }
  }

  return (
    <div className="pt-card pt-fade-in" style={{ padding: 14, margin: "8px 0" }}>
      <div style={{ fontWeight: 600, marginBottom: 8 }}>
        <InlineCode text={spec.question} />
      </div>
      {spec.code && (
        <div style={{ marginBottom: 8 }}>
          <LessonContent markdown={`\`\`\`python\n${spec.code}\n\`\`\``} streaming />
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {spec.options.map((option, i) => {
          const isChosen = selected === i;
          const showCorrect = selected !== null && i === spec.correctIndex;
          return (
            <button
              type="button"
              key={i}
              onClick={() => handleSelect(i)}
              disabled={selected !== null}
              style={{
                textAlign: "left",
                padding: "8px 10px",
                borderRadius: "var(--radius-sm)",
                border: "1px solid",
                borderColor: showCorrect ? "#16a34a" : isChosen ? "#dc2626" : "var(--border-color)",
                background: showCorrect ? "#16a34a22" : isChosen ? "#dc262622" : "transparent",
                color: "inherit",
                cursor: selected === null ? "pointer" : "default",
                // An option is often multi-line program output — collapsed to one line it looked identical
                // to a single-line distractor.
                whiteSpace: "pre-wrap",
              }}
            >
              {option}
            </button>
          );
        })}
      </div>
      {selected !== null && (
        <div style={{ marginTop: 8, fontSize: 15 }}>
          <span style={{ color: isCorrect ? "#16a34a" : "#dc2626", fontWeight: 600 }}>
            {isCorrect ? t("correct", language) : t("incorrect", language)}
          </span>
          {spec.explanation && (
            <span style={{ color: "var(--muted)" }}>
              {" "}
              <InlineCode text={spec.explanation} />
            </span>
          )}
        </div>
      )}
    </div>
  );
}
