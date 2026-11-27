"use client";

import { useEffect, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { verifyMarkdownCode } from "@/lib/lesson/requests";
import type { ExerciseSpec } from "@/lib/lesson-blocks";
import { streamChatRequest } from "@/lib/stream-chat";
import { finishReviewText, hideOpenFence, prepareReviewText } from "@/lib/utils/markdown";
import CodeEditor from "./CodeEditor";
import type { RunOutcome } from "./Console";
import InteractiveConsole, { type InteractiveConsoleHandle } from "./InteractiveConsole";
import LessonContent from "./LessonContent";
import Spinner from "./Spinner";

interface ExerciseBlockProps {
  spec: ExerciseSpec;
  userSlug: string;
  topicId: string;
  language?: string;
  onChecked?: () => void;
  // Reports the editor's current text, so the chat can see what the student is working on.
  onCodeChange?: (code: string) => void;
  // false when rendered from free chat (see LessonContent.tsx) instead of the lesson stepper. Sent with the review request as
  // isFreeChat: the server then does not count the exercise towards the student's progress (lib/chat/review-outcome.ts).
  // Defaults to true so the stepper (which never passes this prop) counts it.
  trackProgress?: boolean;
  // Which facet of the topic this exercise belongs to. Sent with the requests so the server can confirm exactly this part when
  // the solution is accepted.
  facet?: string;
}

// The prompt is built on the server (lib/langchain/prompts/exercise.ts); only the task and the previous error go over.
function requestSolution(
  userSlug: string,
  task: string,
  feedback: string,
  topicId: string,
  isFreeChat: boolean,
  facet?: string
): Promise<string> {
  return streamChatRequest({
    user: userSlug,
    message: "(suggest a solution)",
    context: { topicId, facet, isFreeChat, disableThinking: true, exerciseSuggest: { task, feedback } },
  });
}

function extractCode(text: string): string {
  const match = text.match(/```(?:python)?\n([\s\S]*?)```/);
  return (match ? match[1] : text).trim();
}

export default function ExerciseBlock({
  spec,
  userSlug,
  topicId,
  language = "English",
  onChecked,
  onCodeChange,
  trackProgress = true,
  facet,
}: ExerciseBlockProps) {
  const [code, setCode] = useState(spec.starterCode ?? t("starterCodePlaceholder", language));
  // The background verification can replace the starter after the card is shown (a solution cut out, a broken
  // starter regenerated, prepared data added). useState only reads its initial value, so the editor kept the
  // original starter (seen live). Take the new one — unless the student has already started editing.
  const shownStarterRef = useRef(code);
  useEffect(() => {
    const next = spec.starterCode ?? t("starterCodePlaceholder", language);
    setCode((current) => (current === shownStarterRef.current ? next : current));
    shownStarterRef.current = next;
  }, [spec.starterCode, language]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: reports only when the text changes, not when the callback identity does
  useEffect(() => {
    onCodeChange?.(code);
  }, [code]);

  const [review, setReview] = useState("");
  const [checking, setChecking] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [checked, setChecked] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestBroken, setSuggestBroken] = useState(false);
  const [started, setStarted] = useState(false);
  const [runFailed, setRunFailed] = useState(false);
  const [running, setRunning] = useState(false);
  const consoleRef = useRef<InteractiveConsoleHandle>(null);

  // Plain run — just executes the code in the terminal so the student can experiment; no review, no
  // progress, doesn't count as checking the exercise (unlike handleCheck below).
  async function handleRun() {
    setStarted(true);
    setRunning(true);
    await consoleRef.current?.run(code);
    setRunning(false);
  }

  async function handleCheck() {
    setStarted(true);
    setChecking(true);
    setReview("");
    setRunFailed(false);
    // Run interactively — if the code calls input(), the terminal below lets the student provide it; the
    // promise only resolves once the process has actually finished.
    // A program that calls input() gets plausible values typed for it, so the check runs hands-free and the review
    // sees a real result. If that fails, the student types the values in the console as before.
    let inputs: string[] = [];
    if (/\binput\s*\(/.test(code)) {
      try {
        const res = await fetch("/api/sample-inputs", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, instructions: spec.instructions }),
        });
        if (res.ok) inputs = ((await res.json()) as { inputs?: string[] }).inputs ?? [];
      } catch {
        inputs = [];
      }
    }
    const result: RunOutcome = await (consoleRef.current?.run(code, { inputs }) ??
      Promise.resolve({ stdout: "", stderr: "Terminal unavailable", exitCode: null, timedOut: false }));

    // Only send genuinely working code to the tutor for review — a SyntaxError/uncaught exception means
    // there's nothing meaningful to review yet (idiomaticity/efficiency feedback on code that doesn't even
    // run is nonsensical, and it's a wasted, tens-of-seconds-long model call the student has to wait
    // through just to be told what the traceback already told them). The error is already visible in the
    // terminal above from the run itself — this just skips the redundant round-trip to the tutor and asks
    // the student to fix it and check again instead.
    if (result.exitCode !== 0 || result.timedOut) {
      setRunFailed(true);
      setChecking(false);
      setChecked(true);
      onChecked?.();
      return;
    }

    setReviewing(true);
    try {
      const reply = await streamChatRequest(
        {
          user: userSlug,
          // The review prompt itself is built on the server (lib/langchain/prompts/exercise.ts): the component only sends data.
          message: "(exercise review)",
          context: {
            exerciseReview: { task: spec.instructions, inputs, language },
            topicId,
            // Same per-facet thread the exercise was generated in (see threadId in app/api/chat/route.ts).
            facet,
            codeBuffer: code,
            lastRunResult: { stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode },
            isFreeChat: !trackProgress,
            disableThinking: true,
          },
        },
        {
          onChunk: (text) => setReview(hideOpenFence(finishReviewText(prepareReviewText(text), code))),
        }
      );
      const fixedReview = finishReviewText(await verifyMarkdownCode(prepareReviewText(reply)), code);
      setReview(fixedReview);
      // Whether the exercise counts is decided on the server after the review (lib/chat/review-outcome.ts), not here.
    } catch (err) {
      const msg = err instanceof Error ? err.message : "check that Ollama is running";
      setReview(`Could not get feedback from the tutor (${msg}).`);
    } finally {
      setChecking(false);
      setReviewing(false);
      setChecked(true);
      onChecked?.();
    }
  }

  async function handleSuggest() {
    setSuggesting(true);
    try {
      // Up to three attempts. A suggestion that doesn't compile or crashes when run (see /api/check-code) is sent
      // back to the model with the error, so the next attempt fixes exactly that; the editor only gets a working one.
      let feedback = "";
      let accepted: string | null = null;
      for (let attempt = 0; attempt < 3 && accepted === null; attempt++) {
        const text = await requestSolution(userSlug, spec.instructions, feedback, topicId, !trackProgress, facet);
        const suggested = extractCode(text);
        const check = await fetch("/api/check-code", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code: suggested, instructions: spec.instructions }),
        })
          .then((r) => r.json() as Promise<{ valid: boolean; error?: string }>)
          .catch((): { valid: boolean; error?: string } => ({ valid: true }));
        if (check.valid) accepted = suggested;
        else feedback = `\n\nYour previous code failed: ${check.error ?? "error"}. Fix exactly that.`;
      }
      if (accepted !== null) {
        setCode(accepted);
        setSuggestBroken(false);
      } else {
        setSuggestBroken(true);
      }
    } catch {
      // silently keep the current code — the student can try again
    } finally {
      setSuggesting(false);
    }
  }

  return (
    // minWidth: 0 — without it a flex column can't shrink below the intrinsic width of its widest child
    // (e.g. an unbreakable inline-code fragment in the tutor's feedback), which pushes the whole exercise
    // card wider than the page container instead of wrapping the text (a real case — see docs/DECISIONS.md).
    <div className="pt-card pt-fade-in" style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0, padding: 18 }}>
      {/* Code in the task text is an illustration (a call that needs the student's function) — no Run button. */}
      <LessonContent markdown={spec.instructions.replace(/```python\b/g, "```py")} language={language} />
      <CodeEditor value={code} onChange={setCode} autoHeight={{ min: 90, max: 800 }} />
      <div className="exercise-actions" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          onClick={handleRun}
          disabled={running || checking}
          style={{ padding: "8px 14px", fontSize: 13, alignSelf: "flex-start" }}
        >
          {running ? <Spinner label={t("running", language)} /> : t("runButton", language)}
        </button>
        <button
          type="button"
          onClick={handleSuggest}
          disabled={suggesting || checking || running}
          title={t("suggestTitle", language)}
          style={{ padding: "8px 14px", fontSize: 13, alignSelf: "flex-start" }}
        >
          {suggesting ? <Spinner label={t("tutorThinking", language)} /> : t("suggestSolution", language)}
        </button>
        <button
          type="button"
          className="pt-btn-primary"
          onClick={handleCheck}
          disabled={checking || running}
          style={{ padding: "8px 14px", fontSize: 13, alignSelf: "flex-start" }}
        >
          {checking ? <Spinner label={t("checking", language)} /> : `✅ ${t("check", language)}`}
        </button>
      </div>
      {/* The terminal is always mounted (the ref must be ready by the first click), hidden via CSS until
          the first run so an empty block isn't shown prematurely. */}
      <div style={{ display: started ? "block" : "none" }}>
        <InteractiveConsole ref={consoleRef} language={language} />
      </div>
      {reviewing && !review && (
        <div style={{ padding: 8 }}>
          <Spinner label={t("tutorReviewing", language)} />
        </div>
      )}
      {review && (
        // minWidth: 0 — this div is itself a flex item of the column above; without it, it defaults to
        // min-width: auto (its content's max-content width) and can push the card wider than the page,
        // same reason as documented on .lesson-markdown in globals.css.
        <div
          style={{
            border: "1px solid var(--border-color)",
            borderRadius: "var(--radius-sm)",
            padding: 14,
            background: "color-mix(in srgb, var(--accent) 8%, transparent)",
            minWidth: 0,
          }}
        >
          <div style={{ fontWeight: 600, marginBottom: 8 }}>{t("tutorFeedback", language)}</div>
          <LessonContent markdown={review} language={language} streaming={reviewing} runnable="experiments" />
        </div>
      )}
      {suggestBroken && <p style={{ color: "var(--error)", fontSize: 14 }}>{t("suggestBroken", language)}</p>}
      {checked && !review && !checking && (
        <p style={{ color: runFailed ? "var(--error)" : "var(--muted)", fontSize: 14 }}>
          {t(runFailed ? "fixErrorFirst" : "noFeedback", language)}
        </p>
      )}
    </div>
  );
}
