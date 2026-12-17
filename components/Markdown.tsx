"use client";

import { memo, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { t } from "@/lib/i18n";
import { hasNonEnglishCode, normalizeOutputSections } from "@/lib/lesson-blocks";
import { codeDunderNames, replaceInlineLatex } from "@/lib/utils/markdown";
import RunnableCodeBlock from "./RunnableCodeBlock";
import "highlight.js/styles/github-dark.css";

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

// A fenced block that a caller wants to show as something other than code (a quiz, an exercise): null leaves it as code.
export type FenceRenderer = (fence: { className: string; raw: string }) => ReactNode | null;

interface MarkdownProps {
  markdown: string;
  language?: string;
  // While text is still streaming (see ExerciseBlock/ChatPanel), the markdown grows with every chunk, and react-markdown recreates
  // code nodes on every re-render — RunnableCodeBlock inside them would get recreated along with it (Monaco re-initializing on every
  // chunk — hence the "loading" flicker). While streaming=true, code is shown statically (just highlighting, no interactivity); once
  // the text is finalized, the component re-renders with full interactivity.
  streaming?: boolean;
  // false: code is only shown, without the "Run" button (the chat — its snippets are explanations, not tasks).
  // "experiments": only code one can experiment with gets the button: it prints a result and has a variable or logic to change (a
  // review: its short snippets illustrate a remark and have nothing to run, a worked solution does).
  runnable?: boolean | "experiments";
  // Must be stable between renders (memoize it): a new function each time would rebuild the whole tree.
  renderFence?: FenceRenderer;
}

function RunnableOrPlain({
  className,
  children,
  language,
  runnable,
  rest,
}: {
  className: string;
  children: ReactNode;
  language?: string;
  runnable: boolean | "experiments";
  rest: object;
}) {
  const isBlock = /language-/.test(className);
  const lang = className.match(/language-(\w+)/)?.[1];
  const plain = (
    <code className={className} {...rest}>
      {children}
    </code>
  );
  if (runnable && isBlock && lang === "python") {
    const code = extractText(children).replace(/\n$/, "");
    // A short illustration in a review is shown as code only.
    if (runnable === "experiments" && !isExperimentable(code)) return <pre>{plain}</pre>;
    // Withholds the "▶ Run" affordance from code that violates the "code stays 100% English" rule (e.g. a Russian-named abstract
    // syntax pattern, `for элемент in последовательность:`, shown as if it were a real runnable example) — a structural fallback for a
    // prompt compliance gap confirmed recurring even after strengthening the prompt twice, see hasNonEnglishCode()'s own comment in
    // lib/lesson-blocks/ for why this is detected rather than auto-repaired.
    if (!hasNonEnglishCode(code)) return <RunnableCodeBlock code={code} language={language} />;
  }
  return isBlock ? <pre>{plain}</pre> : plain;
}

// Memoized because a sibling state change in the parent (e.g. ExerciseBlock's `review` text growing while the tutor's feedback streams
// in, or its `code` editor state on every keystroke) otherwise re-renders this component too, even when its own props haven't changed —
// react-markdown then rebuilds the whole element tree, recreating any RunnableCodeBlock (a Monaco editor) inside it and making it
// flash/reload. All props here are primitives (or a stable function), so React's default shallow comparison is the right equality.
function Markdown({ markdown, language, streaming, runnable = true, renderFence }: MarkdownProps) {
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
          // We decide ourselves how to wrap a code block (a plain <pre>, RunnableCodeBlock, or an embedded block) — see code() below.
          pre({ children }) {
            return <>{children}</>;
          },
          code({ className = "", children, ...rest }) {
            if (!streaming && renderFence) {
              const embedded = renderFence({ className, raw: String(children).replace(/\n$/, "") });
              if (embedded) return embedded;
            }
            return (
              <RunnableOrPlain className={className} language={language} runnable={!streaming && runnable} rest={rest}>
                {children}
              </RunnableOrPlain>
            );
          },
        }}
      >
        {normalizeOutputSections(codeDunderNames(replaceInlineLatex(markdown)), t("outputLabel", language ?? "English"))}
      </ReactMarkdown>
    </div>
  );
}

export default memo(Markdown);
