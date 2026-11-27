"use client";

import { memo, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { t } from "@/lib/i18n";
import {
  dropBlankQuizOptions,
  hasNonEnglishCode,
  isQuizQuestionSpec,
  normalizeOutputSections,
  normalizeSingleQuotedJsonStrings,
  parseExerciseJson,
  parseMultipleQuizQuestions,
} from "@/lib/lesson-blocks";
import { replaceInlineLatex } from "@/lib/utils/markdown";
import ExerciseBlock from "./ExerciseBlock";
import Quiz, { type QuizSpec } from "./Quiz";
import QuizBlock from "./QuizBlock";
import RunnableCodeBlock from "./RunnableCodeBlock";
import "highlight.js/styles/github-dark.css";

function isQuizSpec(value: unknown): value is QuizSpec {
  if (!value || typeof value !== "object") return false;
  if (!dropBlankQuizOptions(value)) return false;
  const v = value as Record<string, unknown>;
  return typeof v.question === "string" && Array.isArray(v.options) && v.options.length >= 2 && typeof v.correctIndex === "number";
}

// rehype-highlight wraps the code block's source text in a bunch of <span class="hljs-..."> elements, so
// String(children) on the highlighted tree wouldn't reconstruct the original text — recursively pull text
// out of every nested element instead, to get the real source to run.
function extractText(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join("");
  if (typeof node === "object" && "props" in node) {
    return extractText((node as { props: { children?: ReactNode } }).props.children);
  }
  return "";
}

interface LessonContentProps {
  markdown: string;
  userSlug?: string;
  topicId?: string;
  language?: string;
  // While text is still streaming (see ExerciseBlock/ChatPanel), the markdown grows with every chunk, and
  // react-markdown recreates code nodes on every re-render — RunnableCodeBlock/Quiz inside them would get
  // recreated along with it (Monaco re-initializing on every chunk — hence the "loading" flicker). While
  // streaming=true, code is shown statically (just highlighting, no interactivity); once the text is
  // finalized, the component re-renders with full interactivity.
  streaming?: boolean;
  // false: code is only shown, without the "Run" button (the chat — its snippets are explanations, not tasks).
  // "experiments": only code one can experiment with gets the button: it prints a result and has a variable or logic to change (a
  // review: its short snippets illustrate a remark and have nothing to run, a worked solution does).
  runnable?: boolean | "experiments";
}

// Code worth running is code one can EXPERIMENT with: it produces a result (print / input) and has something to change: a variable
// to set or logic (a branch, a loop, a function). A bare illustration has nothing to run: `result = 10 and 0` prints nothing,
// `is_active = (5 > 0)` is one expression, `print(10 and 0)` has no variable and no logic.
function isExperimentable(code: string): boolean {
  const lines = code.split("\n").filter((l) => l.trim() !== "" && !l.trim().startsWith("#"));
  if (lines.length < 2 || !/\b(print|input)\s*\(/.test(code)) return false;
  const logic = /^\s*(if|elif|else|for|while|def|class|try|except|with|match)\b|\blambda\b/m.test(code);
  const variable = /^\s*[A-Za-z_][\w, ]*\s*=(?!=)/m.test(code);
  return logic || variable;
}

// Memoized because a sibling state change in the parent (e.g. ExerciseBlock's `review` text growing while
// the tutor's feedback streams in, or its `code` editor state on every keystroke) otherwise re-renders this
// component too, even when its own props (markdown/language/streaming) haven't changed — react-markdown
// then rebuilds the whole element tree, recreating any RunnableCodeBlock (a Monaco editor) inside it and
// making it flash/reload. This showed up specifically for an exercise's `instructions` block (its own
// example code, rendered with no `streaming` prop) while the review below it was streaming — the review's
// own LessonContent was already protected via `streaming={reviewing}` (see ExerciseBlock and the docs/DECISIONS.md
// entry on this), but a sibling re-render still repainted the unrelated instructions block above it. All
// props here are primitives, so React's default shallow comparison is exactly the right equality check.
function LessonContent({ markdown, userSlug, topicId, language, streaming, runnable = true }: LessonContentProps) {
  return (
    <div className="lesson-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeHighlight]}
        components={{
          table({ children }) {
            return (
              <div className="table-scroll">
                <table>{children}</table>
              </div>
            );
          },
          pre({ children }) {
            // We decide ourselves how to wrap a code block (a plain <pre>, RunnableCodeBlock, or Quiz) —
            // see code() below, so here we just pass the children through without an extra <pre>.
            return <>{children}</>;
          },
          code(props) {
            const { className, children, ...rest } = props;
            const isBlock = /language-/.test(className ?? "");

            if (!streaming && /language-quiz/.test(className ?? "")) {
              const raw = String(children).replace(/\n$/, "");
              // Same repair as the main lesson-stepper parser (lib/lesson-blocks/) — a quiz reaching this
              // free-chat/live-render path can have the exact same Python-single-quote-literal slip (e.g.
              // an "options" entry like '"Hi"' demonstrating a double-quoted Python string), which plain
              // JSON.parse rejects. See docs/DECISIONS.md for the real production case this fixes.
              const normalized = normalizeSingleQuotedJsonStrings(raw);
              let single: unknown;
              try {
                single = JSON.parse(normalized);
              } catch {
                single = undefined;
              }
              // The plain radio-button <Quiz> widget only supports the simple single-answer shape
              // (isQuizSpec: a bare correctIndex) — it predates "type: multiple" checkbox questions and
              // multi-question fences entirely. For anything it can't handle, fall back to QuizBlock (the
              // same component the lesson stepper uses for BOTH shapes, with one shared "Check" button) —
              // covers a single "type: multiple" question (a real gap: JSON.parse succeeds but isQuizSpec
              // is false, so this used to silently fall through to raw code) and several questions crammed
              // into one fence (JSON.parse throws outright — the same bug already fixed in
              // parseLessonBlocks(), just not previously reachable from this separate free-chat path; see
              // docs/DECISIONS.md for the real production case).
              // trackProgress={false} on both: a quiz reached via this free-chat/live-render path is for
              // exploring/checking understanding, not the graded stepper flow — it must not touch the
              // student's recorded attempts/score/status (explicit requirement, not just a nice-to-have).
              if (single !== undefined) {
                if (isQuizSpec(single))
                  return <Quiz spec={single} userSlug={userSlug} topicId={topicId} language={language} trackProgress={false} />;
                if (userSlug && topicId && isQuizQuestionSpec(single)) {
                  return (
                    <QuizBlock
                      questions={[single]}
                      userSlug={userSlug}
                      topicId={topicId}
                      language={language ?? "English"}
                      trackProgress={false}
                    />
                  );
                }
              } else if (userSlug && topicId) {
                const questions = parseMultipleQuizQuestions(raw);
                if (questions) {
                  return (
                    <QuizBlock
                      questions={questions}
                      userSlug={userSlug}
                      topicId={topicId}
                      language={language ?? "English"}
                      trackProgress={false}
                    />
                  );
                }
              }
              // if nothing above recovered it, fall through to showing it as plain code below
            }

            // The lesson stepper (app/lesson/[topicId]/page.tsx) parses ```exercise into its own dedicated
            // step via parseLessonBlocks() before this component ever sees it — but the tutor uses the SAME
            // system prompt for free chat, and can just as easily write a ```exercise block there too (e.g.
            // asked for a practice task in chat). Until this fix, there was no handling for it here at all
            // (unlike ```quiz above), so it silently fell through to a plain highlighted code block — the
            // student saw raw, if perfectly valid, JSON instead of an actual exercise card (a real reported
            // case — see docs/DECISIONS.md). Reuses parseExerciseJson() (the same repair chain the stepper uses) and
            // the real ExerciseBlock component — chat has userSlug/topicId in scope for a lesson topic's
            // chat drawer, so the exercise is fully interactive (editor, Check, code review) there too. Falls
            // back to the plain code rendering below if either id is missing (e.g. a context with no active
            // topic) or the JSON doesn't parse, exactly like the ```quiz path above.
            if (!streaming && /language-exercise/.test(className ?? "") && userSlug && topicId) {
              const raw = String(children).replace(/\n$/, "");
              const spec = parseExerciseJson(raw);
              // trackProgress={false} — see the same note on the quiz branch above; a code review
              // triggered from a chat-rendered exercise must not touch the student's recorded progress.
              if (spec)
                return <ExerciseBlock spec={spec} userSlug={userSlug} topicId={topicId} language={language} trackProgress={false} />;
            }

            const lang = (className ?? "").match(/language-(\w+)/)?.[1];
            if (!streaming && runnable && isBlock && lang === "python") {
              const code = extractText(children).replace(/\n$/, "");
              // A short illustration in a review is shown as code only.
              if (runnable === "experiments" && !isExperimentable(code)) return <pre>{<code className={className}>{children}</code>}</pre>;
              // Withholds the "▶ Run" affordance from code that violates the "code stays 100% English"
              // rule (e.g. a Russian-named abstract syntax pattern, `for элемент in последовательность:`,
              // shown as if it were a real runnable example) — a structural fallback for a prompt
              // compliance gap confirmed recurring even after strengthening the prompt twice, see
              // hasNonEnglishCode()'s own comment in lib/lesson-blocks/ for why this is detected rather
              // than auto-repaired. Falls through to the same plain static highlighted rendering used when
              // a quiz/exercise fence fails to parse, just below.
              if (!hasNonEnglishCode(code)) return <RunnableCodeBlock code={code} language={language} />;
            }

            const highlighted = (
              <code className={className} {...rest}>
                {children}
              </code>
            );

            if (isBlock) {
              return <pre>{highlighted}</pre>;
            }

            return highlighted;
          },
        }}
      >
        {normalizeOutputSections(replaceInlineLatex(markdown), t("outputLabel", language ?? "English"))}
      </ReactMarkdown>
    </div>
  );
}

export default memo(LessonContent);
