// Two recurring problems with the "Output:" part of a theory code example (both seen in real screenshots):
// (1) the label is written in English ("Output:") even in a Russian/Spanish lesson; (2) the program's
// output is written as plain prose lines right under the label instead of in a code block, so markdown
// joins them into one paragraph — "i = 0\ni = 1\ni = 2" rendered as "i = 0 i = 1 i = 2". This rewrites a
// standalone output-label line (any of the three languages, optionally bold, colon optional) to the
// profile's own label, and if the lines right after it aren't already a fenced block, wraps them (up to the
// next blank line/heading) in a ```text fence so line breaks survive. Code fences are left untouched.
// A third, real observed variant: the model writes it as `# Output:` (echoing the code-block rules' own inline-comment
// example, `print(x)  # Output: 5`, but as a bare line OUTSIDE any code fence instead of attached to a
// print() call inside one) — in plain markdown, a line starting with "# " is an H1 HEADING, so this
// rendered as one giant heading sitting in the middle of the theory instead of a small output label. The
// optional leading `#{0,6}\s*` strips that off before matching the label word itself.
export const OUTPUT_LABEL_LINE_RE =
  /^\s*#{0,6}\s*(?:\*\*|__)?\s*(?:output|result|вывод|результат|salida|resultado)\s*:?\s*(?:\*\*|__)?\s*:?\s*$/i;

// A line right under an output section that is the lesson's prose, not program output: anything with Cyrillic
// (lesson code and its output stay English, so Cyrillic can only be the explanation), or a markdown list item,
// quote, bold lead-in, heading or numbered step. Output lines are only collected up to such a line — before, an
// explanation written straight under the output with no blank line was swallowed into the output box.
export function isLikelyProseLine(line: string): boolean {
  // Cyrillic alone isn't enough: a program may print Russian text ("Привет, мир!"). Prose is a Cyrillic sentence that
  // ends with a full stop or is long; output lines are short and rarely end with a period.
  const trimmed = line.trim();
  const russianProse = /[а-яё]/i.test(line) && (trimmed.endsWith(".") || trimmed.length > 70);
  return russianProse || /^\s*([-*+]\s|>\s|\*\*|#{1,6}\s|\d+[.)]\s)/.test(line);
}

// A related real case: the expected output written as bare "# Output: ..." lines OUTSIDE any code fence, one per
// printed line (the later ones often just "# <text>"). Markdown renders each as a giant H1. A run of such lines
// starting with an output label becomes an "Output:" label plus a ```text block, which the sync/normalise steps
// then treat like any other output section.
const HASH_OUTPUT_START_RE = /^#\s*(?:output|result|вывод|результат|salida|resultado)\s*:\s*(.*)$/i;

// The model sometimes glues the next sentence onto a closing fence ("```Now let's check…"). Markdown then reads it
// as an opening fence and everything after turns into one code block (seen live). Inside a fence, a ``` line with
// text after it is split into the closing fence and the text.
export function splitGluedClosingFences(markdown: string): string {
  const out: string[] = [];
  let inFence = false;
  for (const line of markdown.split("\n")) {
    const m = /^(\s*```)(.*)$/.exec(line);
    if (!m) {
      out.push(line);
      continue;
    }
    if (inFence && m[2].trim()) {
      out.push(m[1], "", m[2].trim());
      inFence = false;
      continue;
    }
    out.push(line);
    inFence = !inFence;
  }
  return out.join("\n");
}

export function fixHashOutputLines(rawMarkdown: string): string {
  const lines = splitGluedClosingFences(rawMarkdown).split("\n");
  const out: string[] = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    const start = !inFence ? HASH_OUTPUT_START_RE.exec(line) : null;
    if (!start) {
      out.push(line);
      continue;
    }
    // Following "# …" lines are output too. Only the "# " marker is removed — the rest of the line keeps its
    // spaces, which often align the output in columns.
    const outputLines = start[1].trim() ? [start[1]] : [];
    let j = i + 1;
    while (j < lines.length && /^#\s+\S/.test(lines[j])) {
      outputLines.push(lines[j].replace(/^# ?/, "").replace(/^(?:output|result|вывод|результат|salida|resultado)\s*:\s*/i, ""));
      j++;
    }
    // A bare "# Output:" label with plain (unmarked) lines after it is handled by normalizeOutputSections instead.
    if (outputLines.length === 0) {
      out.push(line);
      continue;
    }
    out.push("**Output:**", "", "```text", ...outputLines, "```");
    i = j - 1;
  }
  return out.join("\n");
}

export function normalizeOutputSections(markdown: string, localizedLabel: string): string {
  const lines = fixHashOutputLines(markdown).split("\n");
  const out: string[] = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence || !OUTPUT_LABEL_LINE_RE.test(line)) {
      out.push(line);
      continue;
    }
    out.push(`**${localizedLabel}**`);
    let j = i + 1;
    while (j < lines.length && lines[j].trim() === "") j++;
    // Output written as a ```python (or language-less) block would render as a runnable editor with a "Run"
    // button — it's output, not code: shown as plain text instead.
    if (j < lines.length && /^\s*```(python|py)?\s*$/.test(lines[j])) {
      out.push(...lines.slice(i + 1, j), "```text");
      i = j;
      inFence = true;
      continue;
    }
    if (j >= lines.length || /^\s*```/.test(lines[j]) || /^#{1,6}\s/.test(lines[j])) continue;
    const outputLines: string[] = [];
    while (
      j < lines.length &&
      lines[j].trim() !== "" &&
      !/^#{1,6}\s/.test(lines[j]) &&
      !/^\s*```/.test(lines[j]) &&
      !isLikelyProseLine(lines[j])
    ) {
      outputLines.push(lines[j]);
      j++;
    }
    out.push("", "```text", ...outputLines, "```");
    if (j < lines.length && lines[j].trim() !== "") out.push(""); // prose right after the output stays its own paragraph
    i = j - 1;
  }
  return out.join("\n");
}
