// Makes hand-written output claims in lesson examples agree with the real stdout of the run (see code-repair.ts).
import { isLikelyProseLine, OUTPUT_LABEL_LINE_RE } from "@/lib/lesson-blocks";

// The model writes the expected output of an example by hand — in a "Output:" section under the code, and/or
// as trailing comments on print lines ("print(count_vowels('programming'))  # should print 4") — and it's
// sometimes simply wrong (a real reported case: the comment and the Output section said 4, the code
// actually prints 7). Since every theory example is already RUN below anyway, the real stdout is known for
// free; these two helpers make the hand-written claims agree with it.

// Replaces the content of an output section that directly follows a code example (optional blank lines, a
// standalone "Output:"-style label line, then either a fenced block or plain lines up to a blank line/
// heading) with the real stdout. Returns the gap text unchanged if it doesn't start with such a section.
export function syncOutputSection(gap: string, stdout: string): string {
  const realLines = stdout.replace(/\s+$/, "").split("\n");
  if (realLines.length === 1 && realLines[0] === "") return gap;
  const lines = gap.split("\n");
  let i = 0;
  while (i < lines.length && lines[i].trim() === "") i++;
  if (i >= lines.length || !OUTPUT_LABEL_LINE_RE.test(lines[i])) return gap;
  let j = i + 1;
  while (j < lines.length && lines[j].trim() === "") j++;
  if (j >= lines.length || /^#{1,6}\s/.test(lines[j])) return gap;
  let end: number; // exclusive
  if (/^\s*```/.test(lines[j])) {
    let k = j + 1;
    while (k < lines.length && !/^\s*```/.test(lines[k])) k++;
    if (k >= lines.length) return gap; // unterminated fence — don't guess
    end = k + 1;
  } else {
    end = j;
    while (end < lines.length && lines[end].trim() !== "" && !/^#{1,6}\s/.test(lines[end]) && !isLikelyProseLine(lines[end])) end++;
    if (end === j) return gap; // the "output" is actually prose — nothing to replace
  }
  return [...lines.slice(0, j), "```text", ...realLines, "```", ...lines.slice(end)].join("\n");
}

// Index of a trailing "#" comment on a code line (outside string literals), or -1.
function commentStart(line: string): number {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = null;
    } else if (c === "'" || c === '"') quote = c;
    else if (c === "#") return i;
  }
  return -1;
}

const OUTPUT_CLAIM_RE = /(вывод|выведет|выводит|печата|должн|output|print|result|→|=>|salida|imprim|resultado|debe|^\s*[-\d['"({])/i;

// Fixes a trailing output-claim comment on a top-level print() line when it disagrees with what that line
// actually printed. Only attempted when the line ↔ output mapping is unambiguous: every print() call in the
// code is a single top-level line (no prints inside loops/functions), there's no end=/sep= or "\n" that
// would change how many lines one print produces, and the number of such prints equals the number of
// stdout lines. A comment that already contains the real value is left alone (so "# 2 (и, е)" survives);
// a wrong one is replaced with "# → <real output>".
export function syncPrintComments(code: string, stdout: string): string {
  if (/\b(end|sep)\s*=|\\n|\bfile\s*=/.test(code)) return code;
  const realLines = stdout.replace(/\s+$/, "").split("\n");
  const lines = code.split("\n");
  const allPrints = lines.filter((l) => /\bprint\s*\(/.test(l));
  const topLevel = lines.map((l, i) => ({ l, i })).filter(({ l }) => /^print\s*\(/.test(l));
  if (topLevel.length === 0 || topLevel.length !== allPrints.length || topLevel.length !== realLines.length) return code;
  topLevel.forEach(({ l, i }, k) => {
    const hash = commentStart(l);
    if (hash === -1) return;
    const comment = l.slice(hash + 1);
    const actual = realLines[k].trim();
    if (!actual || !OUTPUT_CLAIM_RE.test(comment) || comment.includes(actual)) return;
    lines[i] = `${l.slice(0, hash).replace(/\s+$/, "")}  # → ${actual}`;
  });
  return lines.join("\n");
}

const OUTPUT_COMMENT_RE = /^#\s*(output|вывод|salida)\s*:/i;
const MAX_OUTPUT_LINES = 20;

// Replaces the "# Output:" comment block that ends an example (the system prompt asks for one) with what the run really printed. The
// block stands for the whole output, so it is only rewritten when it is the last thing in the code and the only one of its kind.
export function syncFinalOutputComment(code: string, stdout: string): string {
  const lines = code.replace(/\s+$/, "").split("\n");
  const start = lines.findIndex((line) => OUTPUT_COMMENT_RE.test(line));
  if (start === -1 || !stdout.trim()) return code;
  const block = lines.slice(start);
  const isFinal = block.every((line) => !line.trim() || line.startsWith("#"));
  if (!isFinal || block.slice(1).some((line) => OUTPUT_COMMENT_RE.test(line))) return code;

  const label = block[0].slice(0, block[0].indexOf(":") + 1);
  const real = stdout.replace(/\s+$/, "").split("\n");
  const shown = real.length > MAX_OUTPUT_LINES ? [...real.slice(0, MAX_OUTPUT_LINES), "..."] : real;
  const comment = shown.length === 1 ? [`${label} ${shown[0]}`] : [label, ...shown.map((line) => `# ${line}`.trimEnd())];
  return [...lines.slice(0, start), ...comment].join("\n") + (code.endsWith("\n") ? "\n" : "");
}

// A "# Output: ..." line after each print, instead of one block at the end: each is made to agree with its own print. Only when it is clear
// which line belongs to which (every print is a top-level line with one line of output and one comment right under it).
export function syncOutputCommentPerPrint(code: string, stdout: string): string {
  const lines = code.split("\n");
  const printed = stdout.replace(/\s+$/, "").split("\n");
  const prints = lines.flatMap((line, i) => (/\bprint\s*\(/.test(line) ? [i] : []));
  const comments = lines.flatMap((line, i) => (OUTPUT_COMMENT_RE.test(line) ? [i] : []));
  const paired = prints.length === comments.length && prints.every((at, k) => lines[at].startsWith("print") && comments[k] === at + 1);
  if (prints.length < 2 || !paired || printed.length !== prints.length) return code;
  comments.forEach((at, k) => {
    lines[at] = `${lines[at].slice(0, lines[at].indexOf(":") + 1)} ${printed[k]}`;
  });
  return lines.join("\n");
}
