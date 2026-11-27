import type { QuizQuestionSpec } from "@/lib/lesson-blocks";

// Questions about what the code prints are decided by running it (verifyQuizCodeAnswers), not by this check.
export const OUTPUT_QUESTION_RE = /выведет|вывод|напечата|печата|результат|\b(prints?|output|result)\b|imprim|salida|resultado/i;

// A question whose code already contains the answer ("which function finds the smallest item?" under `min(data)`): the student only
// reads it off. Applies to questions that are not about the code's output, when the correct option is a name or call
// (`min()`, `len`) that the code itself calls, or whose whole text is in the code (a call written out as an option and as a line of the code).
export function codeRevealsAnswer(q: QuizQuestionSpec): boolean {
  if (!q.code || OUTPUT_QUESTION_RE.test(q.question)) return false;
  const marked = q.type === "multiple" ? (q.correctIndexes ?? []) : typeof q.correctIndex === "number" ? [q.correctIndex] : [];
  const squash = (t: string) => t.replace(/\s+/g, "").replace(/["']/g, "'");
  const codeSquashed = squash(q.code);
  return marked.some((i) => {
    // The correct option copied out of the code as it stands (a whole call or line): the code is the answer.
    const own = squash(q.options[i] ?? "").replace(/^`|`$/g, "");
    if (own.length >= 8 && codeSquashed.includes(own)) return true;
    const m = /^([A-Za-z_][\w.]*)\s*(?:\(\s*\))?$/.exec(q.options[i]?.trim() ?? "");
    const name = m?.[1].split(".").pop();
    return !!name && new RegExp(`(^|[^\\w])${name}\\s*\\(`).test(q.code ?? "");
  });
}

// A question about calls of a function that is not shown anywhere: `func(10, city='NY')` in the options while the code has no
// `def func`. Without the parameters nobody can say what such a call does (seen live). Built-ins and methods (`x.items()`) do not count.
const BUILTINS = new Set(
  "print len range int str float bool list dict set tuple frozenset sum min max sorted reversed abs round type input open zip enumerate map filter any all isinstance issubclass id hash repr format divmod pow chr ord bin hex oct iter next callable getattr setattr hasattr vars dir help super object bytes bytearray complex slice staticmethod classmethod property sep end".split(
    " "
  )
);

export function callsUndefinedFunction(q: QuizQuestionSpec): boolean {
  const text = [q.question, ...q.options].join("\n");
  const code = q.code ?? "";
  for (const m of text.matchAll(/(^|[^\w.])([A-Za-z_]\w*)\s*\(/g)) {
    const name = m[2];
    if (
      BUILTINS.has(name) ||
      ["def", "class", "if", "for", "while", "return", "lambda", "not", "and", "or", "in", "is", "print"].includes(name)
    )
      continue;
    if (!new RegExp(`\\b(def|class)\\s+${name}\\b|\\b${name}\\s*=\\s*lambda`).test(code)) return true;
  }
  return false;
}
