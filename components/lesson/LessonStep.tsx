"use client";

import ExerciseBlock from "@/components/ExerciseBlock";
import LessonContent from "@/components/LessonContent";
import QuizBlock from "@/components/QuizBlock";
import Spinner from "@/components/Spinner";
import type { ModelState } from "@/hooks/useModelStatus";
import { t } from "@/lib/i18n";
import type { LessonBlock } from "@/lib/lesson-blocks";

interface Props {
  block: LessonBlock | undefined;
  loading: boolean;
  loadError: string | null;
  modelState: ModelState;
  userSlug: string;
  topicId: string;
  language: string;
  // Remounts a quiz/exercise when a new block arrives: two consecutive ones are the same component at the same tree
  // position, so without a fresh key the second would inherit the first one's answers and "checked" state.
  stepKey: string;
  // The facet the shown batch was generated for — a Check confirms this facet in Excel.
  facet: string | undefined;
  ready: boolean;
  // false when a completed topic is revisited: a Check changes nothing in the progress file.
  trackProgress?: boolean;
  onCodeChange: (code: string) => void;
  // The first step is already shown while the model writes the rest: "Next" waits for it.
  moreComing?: boolean;
  onChecked: () => void;
  onNext: () => void;
}

// One screen of the lesson (theory, quiz or exercise) with its "Next" button, or the spinner / error state.
export default function LessonStep({
  block,
  loading,
  loadError,
  modelState,
  userSlug,
  topicId,
  language,
  stepKey,
  facet,
  ready,
  trackProgress = true,
  onCodeChange,
  moreComing,
  onChecked,
  onNext,
}: Props) {
  return (
    <>
      <div>
        {/* Also while the page is still loading the plan/saved state and nothing is on screen yet — otherwise a
            refresh showed just the title over an empty page until generation started. */}
        {(loading || (!block && !loadError)) && (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12, padding: "80px 0" }}>
            <Spinner label={t(modelState === "loading" ? "modelLoading" : "preparingMaterial", language)} />
            {modelState === "down" && <p style={{ color: "#dc2626", fontSize: 14 }}>{t("ollamaDown", language)}</p>}
          </div>
        )}
        {loadError && <p style={{ color: "var(--error)", textAlign: "center", padding: "40px 0", margin: 0 }}>{loadError}</p>}

        {!loading && block?.kind === "theory" && <LessonContent markdown={block.markdown} language={language} />}

        {!loading && block?.kind === "quiz" && (
          <>
            {/* A lead-in the model wrote right before the quiz, merged onto this screen (mergeLeadInLabels). */}
            {block.intro && <LessonContent markdown={block.intro} language={language} />}
            <QuizBlock
              key={stepKey}
              questions={block.questions}
              userSlug={userSlug}
              topicId={topicId}
              language={language}
              onChecked={onChecked}
              trackProgress={trackProgress}
              facet={facet}
            />
          </>
        )}

        {!loading && block?.kind === "exercise" && (
          <>
            {block.intro && <LessonContent markdown={block.intro} language={language} />}
            <ExerciseBlock
              key={stepKey}
              spec={block.spec}
              userSlug={userSlug}
              topicId={topicId}
              language={language}
              onChecked={onChecked}
              onCodeChange={onCodeChange}
              trackProgress={trackProgress}
              facet={facet}
            />
          </>
        )}
      </div>

      {!loading && block && (
        <div style={{ marginTop: 24, display: "flex", justifyContent: "center" }}>
          {moreComing ? (
            <Spinner label={t("preparingRest", language)} />
          ) : (
            <button
              type="button"
              onClick={onNext}
              disabled={!ready}
              style={{ padding: "12px 32px", borderRadius: 8, fontWeight: 600 }}
              title={ready ? undefined : t("completeCheckFirst", language)}
            >
              {t("next", language)}
            </button>
          )}
        </div>
      )}
    </>
  );
}
