export interface QuizQuestionSpec {
  type?: "single" | "multiple";
  question: string;
  // A separate field for code the question asks about ("what does this code print?") — this field didn't
  // used to exist, and the model would either try to cram the code as text inside question (no line
  // breaks or highlighting — unreadable), or not show the code to the student at all even though the
  // question referred to it (a real case — see docs/DECISIONS.md). Rendered as a separate static code block above
  // the question text.
  code?: string;
  options: string[];
  correctIndex?: number;
  correctIndexes?: number[];
  explanation?: string;
}

export interface ExerciseSpec {
  instructions: string;
  starterCode?: string;
}

export type LessonBlock =
  | { kind: "theory"; markdown: string }
  // intro — a heading/short label that used to precede this block as its OWN near-empty screen (e.g. "##
  // Финальная практика: комплексное решение" right before a ```exercise fence — see
  // dropRedundantLeadInLabels()) — merged onto the SAME step instead of being dropped, so the text isn't
  // lost but also doesn't cost the student an extra "Next" click to reach the actual quiz/exercise. Shown
  // above the interactive card (see app/lesson/[topicId]/page.tsx); absent when the model didn't write a
  // separate lead-in heading at all, which is still the common case.
  | { kind: "quiz"; questions: QuizQuestionSpec[]; intro?: string }
  | { kind: "exercise"; spec: ExerciseSpec; intro?: string };

// A "what does this code print?" quiz question (QuizQuestionSpec.code) has an OBJECTIVELY checkable
// correct answer — unlike most quiz content, we don't have to trust the model got it right. A real observed
// case: the model wrote a fully correct explanation ("0, '', None are falsy, so `or` returns the last
// operand, None") but set `correctIndex` to a DIFFERENT option ("y") than the one its own reasoning (and
// the actual Python semantics) supported — the student saw "y" highlighted as correct and their own,
// genuinely correct, answer ("None") marked wrong. This is exactly the class of mistake the code-block rules of the
// system prompt already asks the model to self-check via run_python before finalizing such a question — but
// prompt compliance isn't guaranteed (see the many other examples of this throughout docs/DECISIONS.md), so this
// verifies it independently after the fact instead: actually run the code (via the caller-provided
// `runCode`, so this same logic works from the browser via /api/run-python — see app/lesson/[topicId]/
// page.tsx — and from the server via a direct runPythonCode() call — see app/api/prefetch-next/route.ts)
// and compare the real stdout against the options.
// Deliberately conservative, to avoid ever "fixing" a question that wasn't actually broken: only touches
// single-answer questions (not "type: multiple" — no single stdout to compare against several correct
// indexes) with a `code` field; only corrects when the real (trimmed) stdout exactly matches EXACTLY ONE
// option's (trimmed) text and that option isn't already the declared correctIndex — an execution error, a
// timeout, no matching option, or more than one option matching (ambiguous) all leave the question
// untouched rather than guess.
// Runs a snippet of Python for a check. `label` is a short description of WHY this run happens ("quiz question 2: answer
// check", "example 3: re-check after repair"), shown in the Terminal panel's log line for the run.
export type QuizCodeRunner = (
  code: string,
  label?: string
) => Promise<{ stdout: string; stderr?: string; exitCode: number | null; timedOut: boolean; checkedStatically?: boolean }>;
