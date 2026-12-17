import ExcelJS from "exceljs";
import { logEvent } from "../../logging/activity-log";
import { cellNumber, cellText, normalizeStatus } from "../cells";
import { atomicWriteWorkbook, userProgressPath, withFileLock } from "../io";
import { META, readMeta } from "../meta";
import type { TopicProgress } from "../schema";
import { TOPIC_SHEETS } from "../schema";
import { hasAspect, mergeAspects, parseAspectList, topicAspects } from "./aspects";
import { checkCompletionGate } from "./completion-gate";
import { formatPartScores, mergePartScore, parsePartScores, partScoreValue } from "./part-scores";

export interface ProgressUpdate {
  id: string;
  status?: TopicProgress["status"];
  score?: number;
  attemptsIncrement?: number;
  difficulties?: string;
  recommendedRevisitId?: string;
  // Full replacement of the persistent covered-aspects list (not an increment) — the caller computes the
  // union with the old value itself, see syncCoveredAspects().
  coveredAspects?: string[];
  // Unlike coveredAspects, this is an ADD/merge (like attemptsIncrement), not a full replacement — the
  // caller (QuizBlock/ExerciseBlock's Check handlers, via PATCH /api/progress) only knows about the ONE
  // facet its own check was for, not the full current list, so merging has to happen here, server-side,
  // reading the current value first. See confirmedAspects' own comment on TopicProgress for why this is a
  // separate signal from coveredAspects.
  confirmedAspectsAdd?: string[];
  // ADD/merge into coveredAspects (column 15), same semantics as confirmedAspectsAdd — used by the lesson page
  // when it actually DISPLAYS a prefetched facet (prefetch requests themselves no longer record coverage).
  coveredAspectsAdd?: string[];
  // Full replacement of the facet plan (column 17) — see TOPIC_COLUMN_DEFS.
  facetPlan?: string[];
  // Appended to the difficulties note (what the student got wrong), not replacing it. Kept short.
  difficultiesAdd?: string;
  // The student has reached the end of the topic's steps (clicked "Next" after the last one): close the topic now if its parts
  // are done. A topic is never closed by the progress updates along the way: with the 80% rule that happened as soon as the last
  // part was SHOWN, while the student was still working on it.
  closeIfReady?: boolean;
  // The teacher's judgement at the end of the topic (lib/langchain/topic-assessment.ts): parts the student must go back to. They
  // lose their confirmation, get a "Revisit [part]: reason" note, and the topic stays open while there are any.
  revisit?: { part: string; reason: string }[];
  // Scores (1-10) of the work just done on parts: merged into the "Part scores" cell (the best of each kind is kept).
  partScores?: { part: string; kind: "quiz" | "exercise"; score: number }[];
}

// What happened to each update: `found` is false for an id that is not in the workbook, `completionRejected` is set
// when a request to close the topic was turned down by the completion gate (the status became needs_review). The agent's
// tool reports both to the model; before, it was always told "updated", so it could announce a topic as completed that
// the gate had just refused to close, or keep working with an id it had invented.
export interface ProgressUpdateResult {
  id: string;
  found: boolean;
  completionRejected?: string;
  // The topic was closed by the server itself: every part is explained and confirmed and the attempts are enough.
  autoCompleted?: boolean;
}

// Columns of a topic row (see TOPIC_COLUMN_DEFS).
const COL = {
  id: 1,
  subtopic: 4,
  status: 8,
  score: 9,
  attempts: 10,
  lastReviewed: 11,
  difficulties: 12,
  revisit: 13,
  covered: 15,
  confirmed: 16,
  plan: 17,
  partScores: 18,
} as const;

interface RowContext {
  slug: string;
  update: ProgressUpdate;
  englishProfile: boolean;
  result: ProgressUpdateResult;
}

const text = (row: ExcelJS.Row, col: number) => cellText(row.getCell(col));
const NOTE_SEPARATOR = "; ";

function findTopicRow(workbook: ExcelJS.Workbook, id: string): ExcelJS.Row | null {
  for (const sheetName of TOPIC_SHEETS) {
    const sheet = workbook.getWorksheet(sheetName);
    if (!sheet) continue;
    for (let n = 2; n <= sheet.rowCount; n++) {
      if (text(sheet.getRow(n), COL.id) === id) return sheet.getRow(n);
    }
  }
  return null;
}

// The file is edited by hand: "Completed", " done " and the like are read as the status they mean (see cells.ts), and the cell is
// rewritten in the canonical form as soon as the app touches the row. Returns the status the row had.
function normalizeTypedStatus(row: ExcelJS.Row) {
  const typed = text(row, COL.status);
  const known = normalizeStatus(typed);
  if (known && known !== typed) row.getCell(COL.status).value = known;
  return known;
}

// A topic a person set back to "not_started" to study it again still holds the old covered and confirmed parts, their scores and the attempts;
// starting it must begin from nothing, not resume at the end of the old plan.
function resetRestartedTopic(row: ExcelJS.Row, known: ReturnType<typeof normalizeStatus>, { slug, update }: RowContext): void {
  const hasOldWork = text(row, COL.covered) || text(row, COL.confirmed) || cellNumber(row.getCell(COL.attempts), 0) > 0;
  if (update.status !== "in_progress" || (known ?? "not_started") !== "not_started" || !hasOldWork) return;
  for (const col of [COL.covered, COL.confirmed, COL.difficulties, COL.partScores]) row.getCell(col).value = "";
  row.getCell(COL.attempts).value = 0;
  row.getCell(COL.score).value = 0;
  logEvent(`updateProgress: topic ${update.id} for ${slug} was set back to not_started by hand — started again from nothing`, "success");
}

// Confirmed aspects are merged here, not at the call site: a client only knows the ONE facet its own check was for, never the full
// list, and merging elsewhere would lose updates between concurrent PATCHes. Computed even without `confirmedAspectsAdd` because the
// completion gate needs the final list. Parts the teacher sent back lose their confirmation.
function mergeConfirmedAspects(row: ExcelJS.Row, update: ProgressUpdate): string[] {
  const current = parseAspectList(text(row, COL.confirmed));
  let final = update.confirmedAspectsAdd ? mergeAspects(current, update.confirmedAspectsAdd) : current;
  const revisitParts = (update.revisit ?? []).map((r) => r.part);
  if (revisitParts.length > 0) final = final.filter((a) => !revisitParts.some((part) => hasAspect([a], part)));
  if (final.join(", ") !== current.join(", ")) row.getCell(COL.confirmed).value = final.join(", ");
  return final;
}

// What went wrong in a part is kept as notes tagged "[part]". Once the part is confirmed, its old notes are history; a part sent
// back gets a "Revisit [part]: reason" note instead.
function updatePartNotes(row: ExcelJS.Row, update: ProgressUpdate): void {
  const notes = () => text(row, COL.difficulties).split(NOTE_SEPARATOR);
  for (const part of update.confirmedAspectsAdd ?? []) {
    row.getCell(COL.difficulties).value = notes()
      .filter((n) => !n.includes(`[${part}]`))
      .join(NOTE_SEPARATOR);
  }
  for (const { part, reason } of update.revisit ?? []) {
    const kept = notes().filter((n) => !n.startsWith(`Revisit [${part}]`));
    row.getCell(COL.difficulties).value = [...kept, `Revisit [${part}]: ${reason.replace(/;/g, ",").slice(0, 160)}`]
      .filter(Boolean)
      .join(NOTE_SEPARATOR);
  }
}

// A "completed" status only stands when the gate allows it; otherwise the topic goes to needs_review with the reason as a note.
function gateRequestedStatus(row: ExcelJS.Row, finalAttempts: number, confirmed: string[], ctx: RowContext) {
  const { update, slug, englishProfile, result } = ctx;
  if (update.status !== "completed") return { status: update.status, note: undefined };
  const verdict = checkCompletionGate({
    finalAttempts,
    englishProfile,
    subtopic: text(row, COL.subtopic),
    facetPlanText: text(row, COL.plan),
    coveredText: text(row, COL.covered),
    confirmedAspects: confirmed,
  });
  if (verdict.allowed) return { status: update.status, note: undefined };
  result.completionRejected = verdict.note ?? verdict.reason;
  logEvent(
    `updateProgress: rejected an attempt to close topic ${update.id} for ${slug} — ${verdict.reason}. Status forced back to needs_review.`,
    "error"
  );
  return { status: "needs_review" as const, note: verdict.note };
}

function writeSimpleFields(row: ExcelJS.Row, update: ProgressUpdate, coverageNote: string | undefined): void {
  if (update.score !== undefined) row.getCell(COL.score).value = update.score;
  row.getCell(COL.lastReviewed).value = new Date().toISOString();
  if (coverageNote) {
    row.getCell(COL.difficulties).value = update.difficulties !== undefined ? `${update.difficulties} ${coverageNote}` : coverageNote;
  } else if (update.difficulties !== undefined) {
    row.getCell(COL.difficulties).value = update.difficulties;
  }
  if (update.recommendedRevisitId !== undefined) row.getCell(COL.revisit).value = update.recommendedRevisitId;
  if (update.coveredAspects !== undefined) row.getCell(COL.covered).value = update.coveredAspects.join(", ");
  if (update.facetPlan !== undefined) row.getCell(COL.plan).value = update.facetPlan.join("\n");
  if (update.coveredAspectsAdd && update.coveredAspectsAdd.length > 0) {
    const current = parseAspectList(text(row, COL.covered));
    const merged = mergeAspects(current, update.coveredAspectsAdd);
    if (merged.length !== current.length) row.getCell(COL.covered).value = merged.join(", ");
  }
  if (update.difficultiesAdd) {
    const note = [text(row, COL.difficulties).trim(), update.difficultiesAdd.trim()].filter(Boolean).join(NOTE_SEPARATOR);
    row.getCell(COL.difficulties).value = note.slice(-600);
  }
}

// The topic's score: the mean score of its parts, as a percentage. A part with scores counts by them; a confirmed part with none
// (marked by hand in the file) counts as 10; a part with neither as 0.
function recomputeTopicScore(row: ExcelJS.Row, aspects: string[], confirmed: string[]): void {
  const scores = parsePartScores(text(row, COL.partScores));
  const keyOf = (aspect: string) => Object.keys(scores).find((k) => k.toLowerCase() === aspect.toLowerCase());
  const total = aspects.reduce((sum, a) => sum + (partScoreValue(scores[keyOf(a) ?? ""]) ?? (hasAspect(confirmed, a) ? 10 : 0)), 0);
  row.getCell(COL.score).value = Math.round((total / aspects.length) * 10);
}

// What follows is decided by the app, not by a model. The score is the share of the topic's parts the student has confirmed (a quiz
// passed or an exercise accepted). The topic closes only when the student has reached its end (closeIfReady) and the parts are
// done: the same gate a model's "completed" had to pass, without depending on a model remembering to ask for it.
function applyDerivedProgress(row: ExcelJS.Row, ctx: RowContext): void {
  const { update, slug, englishProfile, result } = ctx;
  if (update.partScores && update.partScores.length > 0) {
    let scores = parsePartScores(text(row, COL.partScores));
    for (const s of update.partScores) scores = mergePartScore(scores, s.part, s.kind, s.score);
    row.getCell(COL.partScores).value = formatPartScores(scores);
  }
  const planText = text(row, COL.plan);
  const aspects = topicAspects(text(row, COL.subtopic), planText.split("\n"));
  const confirmed = parseAspectList(text(row, COL.confirmed));
  if (update.score === undefined && (update.confirmedAspectsAdd || update.partScores) && aspects.length > 0) {
    recomputeTopicScore(row, aspects, confirmed);
  }
  const canClose =
    update.closeIfReady &&
    (update.revisit ?? []).length === 0 &&
    normalizeStatus(text(row, COL.status)) !== "completed" &&
    !update.status &&
    planText.trim() !== "";
  if (!canClose) return;
  const verdict = checkCompletionGate({
    finalAttempts: cellNumber(row.getCell(COL.attempts), 0),
    englishProfile,
    subtopic: text(row, COL.subtopic),
    facetPlanText: planText,
    coveredText: text(row, COL.covered),
    confirmedAspects: confirmed,
  });
  if (!verdict.allowed) return;
  row.getCell(COL.status).value = "completed";
  result.autoCompleted = true;
  logEvent(`updateProgress: topic ${update.id} for ${slug} completed — every part explained and confirmed`, "success");
}

function applyUpdate(row: ExcelJS.Row, ctx: RowContext): void {
  const { update } = ctx;
  resetRestartedTopic(row, normalizeTypedStatus(row), ctx);
  const finalAttempts = cellNumber(row.getCell(COL.attempts), 0) + (update.attemptsIncrement ?? 0);
  if (update.attemptsIncrement) row.getCell(COL.attempts).value = finalAttempts;
  const confirmed = mergeConfirmedAspects(row, update);
  updatePartNotes(row, update);
  const { status, note } = gateRequestedStatus(row, finalAttempts, confirmed, ctx);
  if (status) row.getCell(COL.status).value = status;
  writeSimpleFields(row, update, note);
  applyDerivedProgress(row, ctx);
}

export async function updateProgress(slug: string, updates: ProgressUpdate[]): Promise<ProgressUpdateResult[]> {
  const filePath = userProgressPath(slug);
  const results: ProgressUpdateResult[] = updates.map((u) => ({ id: u.id, found: false }));
  await withFileLock(filePath, async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    // Read once per call, not per row — the coverage-aspect gate only makes sense for English (curriculum subtopics are English-only;
    // the response text the coverage heuristic scans is written in the student's teaching language). For any other language the
    // heuristic would never match and permanently block completion, so it is skipped, falling back to MIN_ATTEMPTS_FOR_COMPLETED
    // alone. Documented as a known limitation in docs/DECISIONS.md.
    const englishProfile = (readMeta(workbook, META.learningLanguage) || "English").toLowerCase() === "english";
    for (const [index, update] of updates.entries()) {
      const row = findTopicRow(workbook, update.id);
      if (!row) continue;
      results[index].found = true;
      applyUpdate(row, { slug, update, englishProfile, result: results[index] });
    }
    await atomicWriteWorkbook(workbook, filePath);
  });
  return results;
}
