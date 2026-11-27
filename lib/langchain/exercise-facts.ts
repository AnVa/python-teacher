// Facts about a submitted solution that the app can establish with code, where the small model gets them wrong. They go
// into the review request as established facts (see prompts/exercise.ts); this file holds the logic, that one the wording.

// Python keywords/operators a task can require ("use the `or` operator"). Checked by the app, not left to the model: the
// small model reviewed an if/else solution of an `or` task as "correct" three times out of three.
const REQUIRED_KEYWORDS = new Set([
  "and",
  "or",
  "not",
  "in",
  "is",
  "if",
  "elif",
  "else",
  "for",
  "while",
  "try",
  "except",
  "finally",
  "with",
  "lambda",
  "def",
  "class",
  "return",
  "yield",
  "import",
  "break",
  "continue",
  "pass",
  "raise",
  "assert",
  "global",
  "nonlocal",
  "del",
]);

function stripCommentsAndStrings(code: string): string {
  return code
    .replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, " ")
    .replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, " ")
    .replace(/#.*$/gm, " ");
}

// Keywords the task names in backticks that the code never uses (outside comments and strings).
export function missingRequiredKeywords(task: string, code: string): string[] {
  const named = [...new Set([...task.matchAll(/`([a-z]+)`/g)].map((m) => m[1]).filter((w) => REQUIRED_KEYWORDS.has(w)))];
  const bare = stripCommentsAndStrings(code);
  return named.filter((w) => !new RegExp(`\\b${w}\\b`).test(bare));
}
