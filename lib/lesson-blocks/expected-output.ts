import type { ExerciseSpec } from "./types";

// "Expected Output: 6" in a task, or "# The final output should be:" in its starter code, in the three lesson languages.
const LABEL_RE =
  /(?:(?:the\s+)?(?:final|expected)\s+output(?:\s+should\s+be)?|ожидаемый\s+(?:вывод|результат)|(?:salida|resultado)\s+esperad[ao])[*_]*\s*:[*_]*/i;

// "The expected output is `tensor([27.0])`." as a sentence of its own: only a value in backticks counts, so ordinary prose is never taken for one.
const SENTENCE_RE =
  /\s*(?:(?:the\s+)?(?:final|expected)\s+output\s+(?:is|should\s+be|will\s+be)|ожидаемый\s+(?:вывод|результат)\s*[—–-]|(?:la\s+|el\s+)?(?:salida|resultado)\s+esperad[ao]\s+es)\s*`([^`\n]+)`(?:\.|(?=\s*$))/gim;

interface Claim {
  first: number;
  end: number;
  values: string[];
}

const plain = (line: string) =>
  line
    .replace(/^\s*#\s?/, "")
    .replace(/^\s*```.*$/, "")
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .trim();

// The promised output: what follows the label on its line, or else the lines under it up to an empty one.
function findClaim(lines: string[]): Claim | null {
  const first = lines.findIndex((line) => LABEL_RE.test(line));
  if (first < 0) return null;
  const inline = plain(lines[first].slice(lines[first].search(LABEL_RE)).replace(LABEL_RE, ""));
  if (inline) return { first, end: first + 1, values: [inline] };
  let end = first + 1;
  while (end < lines.length && lines[end].trim() !== "") end++;
  return {
    first,
    end,
    values: lines
      .slice(first + 1, end)
      .map(plain)
      .filter(Boolean),
  };
}

const dropWrongSentences = (text: string, printed: Set<string>) =>
  text.replace(SENTENCE_RE, (sentence, value: string) => (printed.has(plain(value)) ? sentence : ""));

function dropWrongClaim(text: string, printed: Set<string>): string {
  const lines = text.split("\n");
  const claim = findClaim(lines);
  if (!claim || claim.values.length === 0 || claim.values.every((value) => printed.has(value))) return text;
  const before = lines[claim.first].slice(0, lines[claim.first].search(LABEL_RE)).replace(/[\s#*_]+$/, "");
  return [...lines.slice(0, claim.first), ...(before ? [before] : []), ...lines.slice(claim.end)].join("\n").trimEnd();
}

// Models promise outputs they did not compute ("Expected Output: 6" where a right solution prints 12), and a student with a right
// solution then looks for a mistake that is not there. A promise the real output of a solution does not confirm is removed: no hint
// is better than a wrong one. Returns null when there is nothing to change.
export function dropWrongExpectedOutput(spec: ExerciseSpec, stdout: string): ExerciseSpec | null {
  const printed = new Set(stdout.split("\n").map(plain));
  const instructions = dropWrongSentences(dropWrongClaim(spec.instructions, printed), printed);
  const starterCode = spec.starterCode && dropWrongClaim(spec.starterCode, printed);
  if (instructions === spec.instructions && starterCode === spec.starterCode) return null;
  return instructions.trim() ? { ...spec, instructions, starterCode } : null;
}
