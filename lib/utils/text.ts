// Generic string helpers (edit distance, Cyrillic→Latin transliteration) used for fuzzy text matching.
export function editDistance(a: string, b: string): number {
  const prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

// The single option that is a near-miss of the real output (edit distance ≤ max(1, 20% of its length)),
// strictly closer than every other option; null if there's none or it's ambiguous. Deliberately tight —
// it must only catch a typo in the intended answer, never turn a real distractor ("1 2 3" vs "0 1 2") into
// the answer.
// Cyrillic → Latin transliteration, so an option where the model slipped some letters into Latin ("к\nо\nd"
// for "к\nо\nд" — possibly several letters at once, which plain edit distance would count as too many
// edits) still compares equal to the real output.
export const TRANSLIT: Record<string, string> = {
  а: "a",
  б: "b",
  в: "v",
  г: "g",
  д: "d",
  е: "e",
  ё: "e",
  ж: "zh",
  з: "z",
  и: "i",
  й: "y",
  к: "k",
  л: "l",
  м: "m",
  н: "n",
  о: "o",
  п: "p",
  р: "r",
  с: "s",
  т: "t",
  у: "u",
  ф: "f",
  х: "h",
  ц: "c",
  ч: "ch",
  ш: "sh",
  щ: "sch",
  ъ: "",
  ы: "y",
  ь: "",
  э: "e",
  ю: "yu",
  я: "ya",
};

export function translit(text: string): string {
  return [...text.toLowerCase()].map((c) => TRANSLIT[c] ?? c).join("");
}

// Collapses whitespace for a compact Terminal line — deliberately NOT truncated: the Terminal panel is the
// main debugging tool, and cut-off tool results/reasoning ("…") hid exactly the details being looked for.
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
