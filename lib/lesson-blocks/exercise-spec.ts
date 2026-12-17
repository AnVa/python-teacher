import { parseBlockJson, scanStringValue, trimObjectKeys } from "./json-repair";
import type { ExerciseSpec } from "./types";

export function isExerciseSpec(value: unknown): value is ExerciseSpec {
  if (!value || typeof value !== "object") return false;
  trimObjectKeys(value);
  return typeof (value as Record<string, unknown>).instructions === "string";
}

export function parseExerciseWithEmbeddedQuotes(body: string): ExerciseSpec | null {
  const startMatch = /\{\s*"instructions"\s*:\s*"/.exec(body);
  if (!startMatch) return null;
  const instrStart = startMatch.index + startMatch[0].length;
  const starterKeyRe = /\s*,\s*"starterCode"\s*:\s*"/y;
  const endObjRe = /\s*\}/y;

  const instr = scanStringValue(body, instrStart, [starterKeyRe, endObjRe]);
  if (!instr) return null;

  if (instr.matchedPatternIndex === 1) {
    return { instructions: instr.value };
  }
  const starter = scanStringValue(body, instr.end, [endObjRe]);
  if (!starter) return null;
  return { instructions: instr.value, starterCode: starter.value };
}

// A recurring, previously-unfixed model mistake, explicitly forbidden by the system prompt (the block rules:
// "starterCode is an EMPTY scaffold... NEVER a ready solution, otherwise there's nothing left for the
// student to do") but still observed in production: starterCode sometimes already contains a fully working
// solution. The most common, narrow, and reliably detectable shape of this: the instructions quote the
// exact output format the program should produce (a single-quoted literal containing a {placeholder}, per
// the prompt's own convention for quoting such templates — see the "IMPORTANT for quiz and exercise" rule),
// and starterCode's own output line already reproduces that literal text verbatim (e.g. instructions ask
// for output like 'Привет, {name}! Тебе {age} лет.' and starterCode's last line is already
// print(f'Привет, {name}! Тебе {age} лет.')) — the exact case reported in a real session. A fully general
// "is this starterCode a complete solution" detector isn't attempted (the same reasoning docs/DECISIONS.md already
// gives for not attempting a general unescaped-quote repair applies here — too easy to misfire on a
// legitimate scaffold that happens to look code-like), but this specific shape is safe and worth catching:
// only the matching line(s) are replaced with a placeholder comment, so any earlier setup/input lines the
// student still needs (or that are legitimate boilerplate) are left untouched rather than discarding the
// whole scaffold.
export function stripExposedOutputTemplate(instructions: string, starterCode: string): string {
  const templates = [...instructions.matchAll(/['"]([^'"\n]{4,})['"]/g)].map((m) => m[1]).filter((t) => t.includes("{") && t.includes("}"));
  if (templates.length === 0) return starterCode;

  let changed = false;
  const result = starterCode.split("\n").map((line) => {
    if (templates.some((t) => line.includes(t))) {
      changed = true;
      const indent = /^\s*/.exec(line)?.[0] ?? "";
      return `${indent}# TODO: print the result here`;
    }
    return line;
  });
  return changed ? result.join("\n") : starterCode;
}

// Full exercise-JSON repair chain (strict parse → leak repair → embedded-quote repair), shared by
// parseLessonBlocks() below (the lesson stepper) AND LessonContent.tsx's inline ```exercise renderer (free
// chat/live rendering, a separate code path — see the "exercise in chat renders as raw JSON" fix in
// docs/DECISIONS.md). Extracted so the two paths can't drift: before this, only the lesson stepper actually parsed
// ```exercise JSON — free chat had no ```exercise handling at all and fell straight through to a plain
// highlighted code block, showing raw (if perfectly valid) JSON to the student whenever the model produced
// an exercise outside the stepper flow.
export function parseExerciseJson(body: string): ExerciseSpec | null {
  const obj = parseBlockJson(body);
  const spec = isExerciseSpec(obj) ? obj : parseExerciseWithEmbeddedQuotes(body);
  if (!spec) return null;
  if (!spec.starterCode) return spec;
  const starter = stripExposedOutputTemplate(spec.instructions, spec.starterCode);
  // Applied here, at parse time, not only in the background verification: that one doesn't run on every path
  // (seen live: a full solution in the editor, no verification request at all).
  return { ...spec, starterCode: stripSolutionFromStarter(starter) ?? starter };
}

// A starter that already contains the solution (seen live: input(), float(), try/except, print all written out, or the one call the task is
// about: `stock = info.get("stock", 0)`) leaves nothing to do. It is reduced to its hint comments plus the data the task works on, which is not
// the solution. A function or class header with an empty body is a legitimate scaffold, so it is not a leak on its own.
const SOLUTION_LINE_RE = /\b(print|input|try|except|for|while|if)\b/;
const LITERAL = String.raw`(\[[^()]*\]|\{[^()]*\}|\([^()]*\)|"[^"]*"|'[^']*'|-?\d+(\.\d+)?|True|False|None)`;
const DATA_RE = new RegExp(String.raw`^[A-Za-z_]\w*\s*(:[^=]+)?=\s*${LITERAL}\s*(#.*)?$`);
const COMPUTED_ASSIGNMENT_RE = /^\s*[A-Za-z_][\w.]*\s*=[^=]/;
const MAX_SCAFFOLD_STATEMENTS = 3;
const EMPTY_STARTER = "# Write your code here\n";

// The template word of an old prompt, and code put behind a "#": both are no hints.
const TEMPLATE_COMMENT_RE = /^\s*#\s*starter\s*$/i;
const COMMENTED_CODE_RE =
  /^\s*#\s*(\w+(\.\w+)?\s*=\s*\S|print\(|def \w+\(|class \w+.*:\s*$|return \w+\s*$|(for \w+ in|while|if|elif) .*:\s*$|else:|pass\s*$|from \w+ import|import \w+\s*$|\.\.\.)/;

const isComment = (statement: string) => statement.trim().startsWith("#");

// Lines joined into statements by their brackets, so that a dict written over several lines stays one piece of data.
function splitStatements(code: string): string[] {
  const statements: string[] = [];
  let open: string[] = [];
  let depth = 0;
  for (const line of code.split("\n")) {
    open.push(line);
    const text = line.replace(/"[^"]*"|'[^']*'/g, "").replace(/#.*/, "");
    depth += (text.match(/[[{(]/g) ?? []).length - (text.match(/[\]})]/g) ?? []).length;
    if (depth > 0) continue;
    statements.push(open.join("\n"));
    open = [];
    depth = 0;
  }
  return open.length > 0 ? [...statements, open.join("\n")] : statements;
}

const isData = (statement: string) => DATA_RE.test(statement.replace(/\n\s*/g, " ").trim()) && !/\bfor\b/.test(statement);

const HEADER_RE = /^(async\s+)?(def|class)\s.*:\s*(#.*)?$/;
const EMPTY_BODY_RE = /^\s+(pass|\.\.\.|#.*)\s*$/;

// The statements of functions and classes whose body is empty: what the student has to fill in, also when the rest of the starter is a solution.
function stubStatements(statements: string[]): Set<number> {
  const stubs = new Set<number>();
  statements.forEach((header, start) => {
    if (!HEADER_RE.test(header)) return;
    const next = statements.findIndex((s, i) => i > start && /^\S/.test(s));
    const body = statements.slice(start + 1, next === -1 ? undefined : next);
    if (!body.every((s) => !s.trim() || EMPTY_BODY_RE.test(s))) return;
    for (let i = start; i <= start + body.length; i++) stubs.add(i);
  });
  return stubs;
}

// Returns the cleaned starter, or null when there is nothing to clean.
export function stripSolutionFromStarter(starter: string): string | null {
  const hintsOnly = starter.split("\n").filter((line) => !TEMPLATE_COMMENT_RE.test(line) && !COMMENTED_CODE_RE.test(line));
  const statements = splitStatements(hintsOnly.join("\n"));
  const code = statements.filter((s) => s.trim() && !isComment(s) && !isData(s));
  const leaked = code.length > MAX_SCAFFOLD_STATEMENTS || code.some((s) => SOLUTION_LINE_RE.test(s) || COMPUTED_ASSIGNMENT_RE.test(s));
  const stubs = stubStatements(statements);
  const kept = leaked ? statements.filter((s, i) => isComment(s) || isData(s) || stubs.has(i)) : statements;
  const result = kept.join("\n").trim();
  if (result === starter.trim()) return null;
  return (result || EMPTY_STARTER.trim()) + "\n";
}
