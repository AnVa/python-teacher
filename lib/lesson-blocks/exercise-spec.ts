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

// A recurring, previously-unfixed model mistake, explicitly forbidden by the system prompt (rule 3:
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

// A starter that already contains the solution (seen live: input(), float(), try/except, print all written out)
// leaves nothing to do. A starter with a solution keyword, or 4+ code lines, is reduced to its comments plus any
// plain data definitions (`items = ["10", "abc"]`, `age = 25`) — the data the task works on is not the solution.
// A function/class header (def, class) or a return is a legitimate scaffold, so it is not a leak on its own.
const SOLUTION_LINE_RE = /\b(print|input|try|except|for|while|if)\b/;
const DATA_LINE_RE = /^[A-Za-z_]\w*\s*=\s*(\[.*\]|\{.*\}|\(.*\)|".*"|'.*'|-?\d+(\.\d+)?|True|False|None)\s*$/;
const EMPTY_STARTER = "# Write your code here\n";

export function stripSolutionFromStarter(starter: string): string | null {
  const code = starter.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#"));
  if (code.length === 0) return null;
  const leaked = code.length >= 4 || code.some((l) => SOLUTION_LINE_RE.test(l));
  if (!leaked) return null;
  const kept = starter.split("\n").filter((l) => l.trim().startsWith("#") || DATA_LINE_RE.test(l.trim()));
  const result = kept.join("\n").trim();
  return (result || EMPTY_STARTER.trim()) + "\n";
}
