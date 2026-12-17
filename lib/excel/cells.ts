import type ExcelJS from "exceljs";
import type { TopicProgress } from "./schema";

// The progress file is edited by hand (that is how a student marks topics they already know), so a cell holds whatever a person
// or a spreadsheet program put there: a string with stray spaces, rich text pasted from another document, a number typed as text
// ("80%"), a formula, a date. `String(cell.value)` turns rich text into "[object Object]" and `Number("80%")` into NaN; these
// readers go through the cell's own text instead and never throw.
export function cellText(cell: ExcelJS.Cell): string {
  try {
    return String(cell.text ?? "").trim();
  } catch {
    return "";
  }
}

export function cellNumber(cell: ExcelJS.Cell, fallback: number): number {
  const text = cellText(cell).replace("%", "").replace(",", ".").trim();
  if (!text) return fallback;
  const n = Number(text);
  return Number.isFinite(n) ? n : fallback;
}

type Status = TopicProgress["status"];

// The four statuses of the drop-down list, plus the other ways a person writes them: any case, spaces or hyphens instead of
// underscores, and a few plain words for "I know this topic" (done, known, skip, ...), also in Russian. Anything else is unknown.
const STATUS_WORDS: Record<string, Status> = {
  not_started: "not_started",
  notstarted: "not_started",
  new: "not_started",
  in_progress: "in_progress",
  inprogress: "in_progress",
  started: "in_progress",
  completed: "completed",
  complete: "completed",
  done: "completed",
  finished: "completed",
  known: "completed",
  skip: "completed",
  skipped: "completed",
  завершено: "completed",
  пройдено: "completed",
  изучено: "completed",
  знаю: "completed",
  пропустить: "completed",
  needs_review: "needs_review",
  needsreview: "needs_review",
  review: "needs_review",
  повторить: "needs_review",
};

export function normalizeStatus(raw: string): Status | null {
  const key = raw
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
  return STATUS_WORDS[key] ?? STATUS_WORDS[key.replace(/_/g, "")] ?? null;
}
