// The "Part scores" cell: one part per line, "any/all: quiz 8, exercise 5" (a person can edit it like any other cell). A part keeps the
// BEST score of each kind: a student who failed an exercise and then solved it is judged by the second try.
export type PartScore = { quiz?: number; exercise?: number };
export type PartScores = Record<string, PartScore>;

export function parsePartScores(text: string): PartScores {
  const out: PartScores = {};
  for (const line of text.split("\n")) {
    const at = line.lastIndexOf(": ");
    if (at <= 0) continue;
    const entry: PartScore = {};
    for (const [, kind, value] of line.slice(at + 2).matchAll(/(quiz|exercise)\s+(\d+)/g)) {
      entry[kind as "quiz" | "exercise"] = Math.min(10, Math.max(1, Number(value)));
    }
    if (entry.quiz !== undefined || entry.exercise !== undefined) out[line.slice(0, at).trim()] = entry;
  }
  return out;
}

export function formatPartScores(scores: PartScores): string {
  return Object.entries(scores)
    .map(
      ([part, s]) =>
        `${part}: ${[s.quiz !== undefined ? `quiz ${s.quiz}` : "", s.exercise !== undefined ? `exercise ${s.exercise}` : ""].filter(Boolean).join(", ")}`
    )
    .join("\n");
}

export function mergePartScore(scores: PartScores, part: string, kind: "quiz" | "exercise", score: number): PartScores {
  const key = Object.keys(scores).find((k) => k.toLowerCase() === part.trim().toLowerCase()) ?? part.trim();
  return { ...scores, [key]: { ...scores[key], [kind]: Math.max(scores[key]?.[kind] ?? 0, score) } };
}

// One number for a part: the mean of what was scored (quiz, exercise); undefined when nothing was.
export function partScoreValue(s: PartScore | undefined): number | undefined {
  const values = [s?.quiz, s?.exercise].filter((v): v is number => v !== undefined);
  return values.length > 0 ? values.reduce((a, b) => a + b, 0) / values.length : undefined;
}
