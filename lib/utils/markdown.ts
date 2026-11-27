import { PREFETCH_ABORTED_MARKER, TRUNCATED_REPLY_MARKER } from "@/lib/chat-markers";
import { isLikelyProseLine } from "@/lib/lesson-blocks/output";
import { stripTextToolCalls } from "./text-tool-calls";
// The lines of a markdown text with every line INSIDE a fenced code block blanked out (same line count, so indexes
// line up with the original). Python comments ("# note") and repeated code lines look like markdown headings or
// repetitions to naive regexes; any check that is about prose must run on this view, not on the raw text.
export function outsideCodeLines(text: string): string[] {
  let inFence = false;
  return text.split("\n").map((line) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      return "";
    }
    return inFence ? "" : line;
  });
}

const normalizeCode = (code: string) =>
  code
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .trim();

// A review that opens by quoting the student's own code back ("Your code: ...") only repeats what is on screen above
// it. Fenced blocks identical to the submitted code (ignoring trailing spaces) are removed, together with a short
// lead-in line right before them ("Ваш код:"). Improved versions differ from the original, so they are never touched.
// Code lines without comments, trimmed — for comparing a snippet with the student's program regardless of indentation.
const codeLinesOf = (code: string) =>
  code
    .split("\n")
    .map((l) =>
      l
        .replace(/\s+#.*$/, "")
        .replace(/^\s*#.*$/, "")
        .trim()
    )
    .filter(Boolean);

// A snippet is an echo when it equals the student's code, or when every code line of it already is a line of the student's
// program (a "tip" that only shows `if a or b:` and a `# ...` placeholder teaches nothing).
function isEchoOfStudentCode(snippet: string, studentCode: string, normalizedStudent: string): boolean {
  if (normalizeCode(snippet) === normalizedStudent) return true;
  const own = new Set(codeLinesOf(studentCode));
  const lines = codeLinesOf(snippet);
  if (lines.length > 0 && lines.every((l) => own.has(l))) return true;
  // The student's own function again, with only another call under it ("process_user('Bob', age=30)"): the same function shown a second
  // time teaches nothing. A changed line INSIDE the function (indented) is a real variation and is not an echo.
  const definitions = [...own].filter((l) => /^(?:def|class)\s/.test(l));
  const rawLines = snippet.split("\n").filter(
    (l) =>
      l
        .replace(/\s+#.*$/, "")
        .replace(/^\s*#.*$/, "")
        .trim() !== ""
  );
  const repeatsDefinition = definitions.length > 0 && definitions.every((d) => lines.includes(d));
  const onlyOtherCalls = rawLines.every((raw) => {
    const code = raw.replace(/\s+#.*$/, "").trim();
    return own.has(code) || !/^\s/.test(raw);
  });
  return repeatsDefinition && onlyOtherCalls;
}

export function dropEchoedStudentCode(markdown: string, studentCode: string): string {
  const target = normalizeCode(studentCode);
  if (!target) return markdown;
  const fence = /(?:^|\n)((?:[^\n]{1,40}:[ \t]*\n+)?)```(?:python|py)?\n([\s\S]*?)```[ \t]*(?=\n|$)/g;
  return markdown
    .replace(fence, (whole, _leadIn: string, body: string) => (isEchoOfStudentCode(body, studentCode, target) ? "\n" : whole))
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+/, "");
}

// Splits markdown into plain-text lines and fenced blocks by walking the lines, so an opening fence is never confused with
// the closing fence of the block before it (matching "```...```" with a regular expression does exactly that when blocks
// follow each other).
interface MarkdownPart {
  fenced: boolean;
  lines: string[]; // for a fenced part: the opening fence, the body and the closing fence (when there is one)
  closed: boolean;
}

function splitFences(markdown: string): MarkdownPart[] {
  const parts: MarkdownPart[] = [];
  let current: MarkdownPart | null = null;
  for (const line of markdown.split("\n")) {
    if (current?.fenced) {
      current.lines.push(line);
      if (/^\s*```\s*$/.test(line)) {
        current.closed = true;
        current = null;
      }
      continue;
    }
    if (/^\s*```\w*\s*$/.test(line)) {
      current = { fenced: true, lines: [line], closed: false };
      parts.push(current);
      continue;
    }
    if (!current || current.fenced) {
      current = { fenced: false, lines: [], closed: true };
      parts.push(current);
    }
    current.lines.push(line);
  }
  return parts;
}

function fenceBody(part: MarkdownPart): string[] {
  return part.lines.slice(1, part.closed ? -1 : undefined);
}

function joinParts(parts: MarkdownPart[]): string {
  return parts
    .map((p) => p.lines.join("\n"))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");
}

// An "Output:" label followed by an empty (or whitespace-only) code block is noise — the model announces output it
// never produced. Removes the empty block and its short label line; non-empty outputs are left alone.
export function dropEmptyOutputSections(markdown: string): string {
  const parts = splitFences(markdown);
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part.fenced || !part.closed || fenceBody(part).some((l) => l.trim() !== "")) continue;
    const before = parts[i - 1];
    if (before && !before.fenced) {
      const lastIdx = [...before.lines.keys()].reverse().find((k) => before.lines[k].trim() !== "");
      if (lastIdx !== undefined && before.lines[lastIdx].trim().length <= 30) before.lines.splice(lastIdx, 1);
    }
    part.lines = [];
  }
  return joinParts(parts);
}

// Small models sometimes lose the line breaks of their markdown: a code fence opened in the middle of a sentence
// ("**Fixed code:** ```python def f(): return 1") and never closed, or a bullet list squashed into one line
// ("...: - `a` is a number - `b` is a bool"). Both render as a wall of text with the code lost in it. Repaired line
// by line, outside of real fences only: a mid-line fence gets its own lines and a closing fence (the code is the rest
// of that line, which stays valid Python when it was a one-liner), and a line with two or more " - `" items is split
// into a list. Well-formed markdown passes through untouched.
function splitGluedList(line: string): string {
  const items = line.split(/\s-\s(?=`|\*\*)/);
  if (items.length >= 3 || (items.length === 2 && /:\s*$/.test(items[0]))) {
    return [items[0], ...items.slice(1).map((i) => `- ${i}`)].join("\n");
  }
  return line;
}

export function repairGluedMarkdown(markdown: string): string {
  const out: string[] = [];
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    const at = line.indexOf("```");
    if (at > 0) {
      const before = line.slice(0, at).trimEnd();
      let rest = line.slice(at + 3).replace(/^(python|py)\b/, "");
      const close = rest.indexOf("```");
      const tail = close >= 0 ? rest.slice(close + 3).trim() : "";
      rest = (close >= 0 ? rest.slice(0, close) : rest).trim();
      if (rest) {
        out.push(splitGluedList(before), "", "```python", rest, "```");
        if (tail) out.push("", tail);
        continue;
      }
    }
    out.push(splitGluedList(line));
  }
  return out.join("\n");
}

// The model often puts a code fence INSIDE a list item, indented ("2. Fix the call:\n   ```python\n   f(1)\n   ```").
// The indentation then travels with the code: the run check sees "IndentationError: unexpected indent", the automatic
// repair "fixes" a perfectly good example into something else, and the chat shows an empty block with the real code
// glued below as plain text (seen live). Indented fences are moved to column 0 and their body is dedented by the
// same amount, so the code is exactly what the model meant. The list text above is kept; a blank line separates them.
export function dedentFences(markdown: string): string {
  const out: string[] = [];
  let indent: number | null = null;
  for (const line of markdown.split("\n")) {
    if (indent === null) {
      const open = line.match(/^([ \t]+)(```\w*)[ \t]*$/);
      if (open) {
        if (out.length > 0 && out[out.length - 1].trim() !== "") out.push("");
        out.push(open[2]);
        indent = open[1].length;
      } else {
        out.push(line);
      }
      continue;
    }
    if (/^[ \t]*```[ \t]*$/.test(line)) {
      out.push("```");
      indent = null;
      continue;
    }
    out.push(line.replace(new RegExp(`^[ \\t]{0,${indent}}`), ""));
  }
  return out.join("\n");
}

// Gemma writes arrows and symbols as inline LaTeX ("$\rightarrow$"), which this app does not render: the student sees
// the raw dollar signs and backslash. The common ones are turned into the real characters; anything else is left alone.
const LATEX_SYMBOLS: Record<string, string> = {
  rightarrow: "→",
  to: "→",
  Rightarrow: "⇒",
  leftarrow: "←",
  leftrightarrow: "↔",
  ne: "≠",
  neq: "≠",
  le: "≤",
  leq: "≤",
  ge: "≥",
  geq: "≥",
  times: "×",
  approx: "≈",
};

// The screen does not render LaTeX, and models write it anyway ("$(N-1)$-й шаг"): `$...$` around a short formula becomes inline code, the
// common commands become their symbols. Currency ("$5 and $6") is left alone: a formula has no digit directly after the opening "$" followed by a space.
export function replaceInlineLatex(markdown: string): string {
  const parts = splitFences(markdown);
  for (const part of parts) {
    if (part.fenced) continue;
    part.lines = part.lines.map((line) =>
      line
        .replace(/\$\\([A-Za-z]+)\$/g, (whole, name: string) => LATEX_SYMBOLS[name] ?? whole)
        .replace(/\$([^$\n]{1,60}?)\$/g, (whole, formula: string) => {
          if (/^\d+\s/.test(formula) || /\s$/.test(formula) || /^\s/.test(formula)) return whole;
          const plain = formula
            .replace(
              /\\([A-Za-z]+)/g,
              (m, name: string) => LATEX_SYMBOLS[name] ?? (name === "cdot" ? "·" : name === "dots" || name === "ldots" ? "…" : m)
            )
            .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1)/($2)")
            .replace(/\^\{([^{}]*)\}/g, "^$1")
            .replace(/_\{([^{}]*)\}/g, "_$1")
            .replace(/[{}]/g, "")
            .replace(/`/g, "");
          return `\`${plain}\``;
        })
    );
  }
  return joinParts(parts);
}

// A review answers one submitted solution; it must not turn into a new lesson step. The review runs in the facet's
// thread, where the rules ask for a quiz and an exercise after the explanation, and the model sometimes continues that
// way (seen live: a correct solution got "Your code is correct" followed by two quiz questions and a new exercise).
// Quiz/exercise fences are cut out, from the opening fence to its closing one (or to the end when the reply was cut off
// mid-block), and so are the stream markers the server appends.
export function dropLessonBlocks(markdown: string): string {
  return markdown
    .split(PREFETCH_ABORTED_MARKER)
    .join("")
    .split(TRUNCATED_REPLY_MARKER)
    .join("")
    .replace(/\n*```(?:quiz|exercise)\b[\s\S]*?(?:```|$)/g, "")
    .replace(/\n+"\s*$/g, "")
    .trimEnd();
}

// The free chat has no coding tasks (they belong to the lesson): an ```exercise block is cut out, from its opening fence to its closing one
// (or to the end while it is still streaming in).
export function dropExerciseBlocks(markdown: string): string {
  return markdown.replace(/\n*```exercise\b[\s\S]*?(?:```|$)/g, "").trimEnd();
}

// A code block that holds only comments and blank lines shows nothing ("# no improvements" in a fence): removed.
export function dropCommentOnlyCode(markdown: string): string {
  const parts = splitFences(markdown);
  for (const part of parts) {
    if (part.fenced && part.closed && fenceBody(part).every((l) => l.trim() === "" || l.trim().startsWith("#"))) part.lines = [];
  }
  return joinParts(parts);
}

// The model sometimes writes a tool call as plain text instead of calling the tool (seen live in a review: a JSON block
// {"tool_name": "update_progress", ...}). It means nothing to the student and is cut out: a fenced JSON block, or a bare
// JSON object, that names one of the tutor's tools.
const TOOL_NAMES_RE =
  /"(?:tool_name|name|tool)"\s*:\s*"(?:update_progress|log_session|read_progress|get_topic|add_topic|run_python|web_search|fetch_url|quiz|exercise)"/;

export function dropLeakedToolCalls(markdown: string): string {
  return stripTextToolCalls(markdown)
    .replace(/\n*```(?:json|tool_code|tool)?\n([\s\S]*?)```[ \t]*(?=\n|$)/g, (whole, body: string) =>
      TOOL_NAMES_RE.test(body) ? "" : whole
    )
    .replace(/\n*\{\s*\n?\s*"(?:tool_name|name|tool)"[\s\S]*?\n\}[ \t]*(?=\n|$)/g, (whole) => (TOOL_NAMES_RE.test(whole) ? "" : whole))
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
}

// Words that do not tie a snippet to the student's program: Python keywords and the built-ins every program uses.
const COMMON_WORDS = new Set(
  (
    "False None True and as assert async await break class continue def del elif else except finally for from global if import in is " +
    "lambda nonlocal not or pass raise return try while with yield print input len range int str float bool list dict set tuple " +
    "type sum min max sorted enumerate zip map filter open abs round isinstance"
  ).split(" ")
);

// Names and string literals tie a snippet to a program; numbers only count when two or more of them are shared (a list of data
// reused), because a single small number such as 10 turns up in every example.
function relatedTokens(code: string): { words: Set<string>; numbers: Set<string> } {
  const words = new Set<string>();
  for (const w of code.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []) if (!COMMON_WORDS.has(w)) words.add(w);
  for (const q of code.match(/"[^"\n]{3,}"|'[^'\n]{3,}'/g) ?? []) words.add(q.slice(1, -1));
  const numbers = new Set(code.match(/\b\d+(?:\.\d+)?\b/g) ?? []);
  return { words, numbers };
}

function sharesSomething(a: ReturnType<typeof relatedTokens>, b: ReturnType<typeof relatedTokens>): boolean {
  return [...a.words].some((w) => b.words.has(w)) || [...a.numbers].filter((n) => b.numbers.has(n)).length >= 2;
}

// A review's example is only worth showing when it is about the student's own program. A tip such as "use snake_case" came with
// `my_variable_name = 10; print(my_variable_name)`: generic filler that shares nothing with the student's code and left the
// student wondering what it was meant to show (seen several times). A snippet that has no name and no number in common with the
// student's code is removed (unless it uses a construct or calls a function: an alternative way), and so is a bare "# Example:" label at the top of a kept one. Nothing is removed when the student's
// own code has nothing to compare with.
export function dropUnrelatedExamples(markdown: string, studentCode: string): string {
  const own = relatedTokens(studentCode);
  const comparable = own.words.size > 0 || own.numbers.size > 1;
  const parts = splitFences(markdown);
  for (const part of parts) {
    if (!part.fenced || !part.closed) continue;
    const body = fenceBody(part);
    // Another way to solve the task has names of its own: a snippet that uses a language construct or calls something other than print()
    // is a real example and stays; what goes is bare filler (assignments and print() of invented names).
    const code = body.join("\n");
    const realExample =
      /\b(for|while|if|def|lambda|class|with|try|import|nonlocal|global|yield|return)\b|\b(?!print\b)[A-Za-z_]\w*\s*\(/.test(code);
    if (comparable && !realExample && !sharesSomething(own, relatedTokens(code))) {
      part.lines = [];
      continue;
    }
    const first = body.findIndex((l) => l.trim() !== "");
    if (first >= 0 && /^\s*#\s*(пример|example|ejemplo)\s*:?\s*$/i.test(body[first])) part.lines.splice(1 + first, 1);
  }
  return joinParts(parts).trimEnd();
}

// The cleaning a review goes through, in two halves around the server-side repair of its code examples
// (verifyMarkdownCode). prepare: things that must go before any code is checked; finish: things that depend on the result.
export function prepareReviewText(text: string): string {
  return dedentFences(dropLeakedToolCalls(dropLessonBlocks(text)));
}

export function finishReviewText(text: string, studentCode: string): string {
  return dropOrphanOutput(
    dropCommentOnlyCode(dropEmptyOutputSections(dropUnrelatedExamples(dropEchoedStudentCode(text, studentCode), studentCode)))
  );
}

// An "# Output:" / "Output:" section that does not follow a code block is left over: its code block was removed (an echo of the
// student's own code, an example that does not fit) or never existed, so it shows a "Output" box that belongs to nothing. An output
// right after a code block is kept.
const OUTPUT_START_RE = /^\s*#{0,6}\s*(?:\*\*|__)?\s*(?:output|result|вывод|результат|salida|resultado)\s*:/i;

export function dropOrphanOutput(markdown: string): string {
  const parts = splitFences(markdown);
  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    if (part.fenced) continue;
    const afterBlock = p > 0 && parts[p - 1].fenced && parts[p - 1].closed;
    let seenText = false;
    const kept: string[] = [];
    for (let i = 0; i < part.lines.length; i++) {
      const line = part.lines[i];
      if (OUTPUT_START_RE.test(line) && !(afterBlock && !seenText)) {
        // The label and the lines under it, up to a blank line or prose.
        let j = i + 1;
        while (j < part.lines.length && part.lines[j].trim() !== "" && !isLikelyProseLine(part.lines[j])) j++;
        i = j - 1;
        continue;
      }
      if (line.trim() !== "") seenText = true;
      kept.push(line);
    }
    part.lines = kept;
  }
  return joinParts(parts).trimEnd();
}

// While a review streams in, a code block that is still open is not shown: whether it is an echo of the student's code (removed when it
// is complete) cannot be known yet, and it used to appear for a moment and then vanish.
export function hideOpenFence(markdown: string): string {
  const parts = splitFences(markdown);
  const last = parts[parts.length - 1];
  if (last?.fenced && !last.closed) parts.pop();
  return joinParts(parts);
}

// The model sometimes writes its own planning before the lesson ("Checking the conditions… I must explain the facet… Starting
// generation. (Self-correction: …)"). That is not for the student. In the text before the first code block, every paragraph
// (and the heading line right before it) that carries such a marker is removed.
const PLANNING_MARKER =
  /self-correction|constraint checklist|начинаю генерацию|проверка условий|я должен (?:объяснить|предоставить|написать|дать)|i must (?:explain|provide|write)|let me (?:plan|check)|starting generation/i;

export function dropReasoningPreamble(markdown: string): string {
  const fenceAt = markdown.search(/^\s*```/m);
  const head = fenceAt === -1 ? markdown : markdown.slice(0, fenceAt);
  const tail = fenceAt === -1 ? "" : markdown.slice(fenceAt);
  if (!PLANNING_MARKER.test(head)) return markdown;
  const paragraphs = head.split(/\n{2,}/);
  const kept: string[] = [];
  for (const p of paragraphs) {
    if (PLANNING_MARKER.test(p)) {
      // A heading kept just before it ("## Проверка условий") belongs to the planning too.
      if (kept.length > 0 && /^#{1,6} [^\n]*$/.test(kept[kept.length - 1].trim())) kept.pop();
      continue;
    }
    kept.push(p);
  }
  // A heading that now stands alone before the block is the planning's own title ("## Проверка условий").
  const cleaned = kept.join("\n\n").trim();
  return cleaned ? `${cleaned}\n\n${tail.trimStart()}` : tail.trimStart();
}

// A bare closing fence with nothing to close ("```" on its own line outside any block), left behind when the model puts the
// `# Output:` lines AFTER the closing fence of a code block and then closes it a second time (seen live, twice in a row). It made the
// number of fences odd, so a complete reply was thrown away as "cut off mid-structure". A bare fence outside a block is a real
// opener only when another bare fence follows before the next tagged one ("```python", "```quiz"); otherwise it is stray and is
// removed. A block that is really left open at the end is not touched, so a cut-off reply is still recognised as cut off.
export function dropStrayFences(markdown: string): string {
  const lines = markdown.split("\n");
  const out: string[] = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const bare = /^\s*```\s*$/.test(line);
    const tagged = /^\s*```\w+\s*$/.test(line);
    if (inFence) {
      if (bare) inFence = false;
      out.push(line);
      continue;
    }
    if (tagged) {
      inFence = true;
      out.push(line);
      continue;
    }
    if (bare) {
      let opener = false;
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s*```\w+\s*$/.test(lines[j])) break;
        if (/^\s*```\s*$/.test(lines[j])) {
          opener = true;
          break;
        }
      }
      if (opener) {
        inFence = true;
        out.push(line);
      }
      continue; // a stray fence is simply dropped
    }
    out.push(line);
  }
  return out.join("\n");
}
