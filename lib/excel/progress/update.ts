import ExcelJS from "exceljs";
import { logEvent } from "../../activity-log";
import { cellNumber, cellText, normalizeStatus } from "../cells";
import { atomicWriteWorkbook, userProgressPath, withFileLock } from "../io";
import type { TopicProgress } from "../schema";
import { META_ROW_LEARNING_LANGUAGE, TOPIC_SHEETS } from "../schema";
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

export async function updateProgress(slug: string, updates: ProgressUpdate[]): Promise<ProgressUpdateResult[]> {
  const filePath = userProgressPath(slug);
  const results: ProgressUpdateResult[] = updates.map((u) => ({ id: u.id, found: false }));
  await withFileLock(filePath, async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);

    // Read once per call, not per row — the coverage-aspect gate below only makes sense for English
    // (curriculum subtopics are English-only; the response text the coverage heuristic scans is written
    // in the student's target teaching language — see getUserLanguage()). For any other language the
    // heuristic would just never match and permanently block completion, so it is skipped, falling back
    // to MIN_ATTEMPTS_FOR_COMPLETED alone. Documented as a known limitation in docs/DECISIONS.md.
    const meta = workbook.getWorksheet("Meta");
    const learningLanguage = String(meta?.getRow(META_ROW_LEARNING_LANGUAGE).getCell(2).value ?? "English").trim();
    const englishProfile = learningLanguage.toLowerCase() === "english";

    for (const [updateIndex, update] of updates.entries()) {
      for (const sheetName of TOPIC_SHEETS) {
        const sheet = workbook.getWorksheet(sheetName);
        if (!sheet) continue;
        let found = false;
        sheet.eachRow((row, rowNumber) => {
          if (rowNumber === 1 || found) return;
          if (cellText(row.getCell(1)) !== update.id) return;
          found = true;
          results[updateIndex].found = true;

          // The file is edited by hand: "Completed", " done " and the like are read as the status they mean (see cells.ts), and the
          // cell is rewritten in the canonical form as soon as the app touches the row.
          const typedStatus = cellText(row.getCell(8));
          const knownStatus = normalizeStatus(typedStatus);
          if (knownStatus && knownStatus !== typedStatus) row.getCell(8).value = knownStatus;
          // A topic a person set back to "not_started" to study it again still holds the old covered and confirmed parts and
          // attempts; starting it must begin from nothing, not resume at the end of the old plan.
          if (
            update.status === "in_progress" &&
            (knownStatus ?? "not_started") === "not_started" &&
            (cellText(row.getCell(15)) || cellText(row.getCell(16)) || cellNumber(row.getCell(10), 0) > 0)
          ) {
            row.getCell(15).value = "";
            row.getCell(16).value = "";
            row.getCell(10).value = 0;
            row.getCell(9).value = 0;
            row.getCell(12).value = "";
            logEvent(
              `updateProgress: topic ${update.id} for ${slug} was set back to not_started by hand — started again from nothing`,
              "success"
            );
          }

          const currentAttempts = cellNumber(row.getCell(10), 0);
          const finalAttempts = currentAttempts + (update.attemptsIncrement ?? 0);
          if (update.attemptsIncrement) row.getCell(10).value = finalAttempts;

          // Confirmed aspects are merged here, not at the call site: a client only knows the ONE facet its own check was
          // for, never the full list, and merging elsewhere would lose updates between concurrent PATCHes. Computed even
          // without `confirmedAspectsAdd` because the completion gate needs the final list.
          const revisitParts = (update.revisit ?? []).map((r) => r.part);
          const currentConfirmed = parseAspectList(cellText(row.getCell(16)));
          let finalConfirmed = update.confirmedAspectsAdd ? mergeAspects(currentConfirmed, update.confirmedAspectsAdd) : currentConfirmed;
          if (revisitParts.length > 0) finalConfirmed = finalConfirmed.filter((a) => !revisitParts.some((r) => hasAspect([a], r)));
          if (finalConfirmed.join(", ") !== currentConfirmed.join(", ")) row.getCell(16).value = finalConfirmed.join(", ");
          // What went wrong in a part is kept as notes tagged "[part]". Once the part is confirmed, its old notes are history.
          for (const part of update.confirmedAspectsAdd ?? []) {
            const kept = cellText(row.getCell(12))
              .split("; ")
              .filter((n) => !n.includes(`[${part}]`));
            row.getCell(12).value = kept.join("; ");
          }
          for (const r of update.revisit ?? []) {
            const kept = cellText(row.getCell(12))
              .split("; ")
              .filter((n) => !n.startsWith(`Revisit [${r.part}]`));
            row.getCell(12).value = [...kept, `Revisit [${r.part}]: ${r.reason.replace(/;/g, ",").slice(0, 160)}`]
              .filter(Boolean)
              .join("; ");
          }

          let finalStatus = update.status;
          let coverageNote: string | undefined;
          if (update.status === "completed") {
            const verdict = checkCompletionGate({
              finalAttempts,
              englishProfile,
              subtopic: cellText(row.getCell(4)),
              facetPlanText: cellText(row.getCell(17)),
              coveredText: cellText(row.getCell(15)),
              confirmedAspects: finalConfirmed,
            });
            if (!verdict.allowed) {
              finalStatus = "needs_review";
              coverageNote = verdict.note;
              results[updateIndex].completionRejected = verdict.note;
              logEvent(
                `updateProgress: rejected an attempt to close topic ${update.id} for ${slug} — ${verdict.reason}. Status forced back to needs_review.`,
                "error"
              );
            }
          }

          if (finalStatus) row.getCell(8).value = finalStatus;

          if (update.score !== undefined) row.getCell(9).value = update.score;
          row.getCell(11).value = new Date().toISOString();
          if (coverageNote) {
            row.getCell(12).value = update.difficulties !== undefined ? `${update.difficulties} ${coverageNote}` : coverageNote;
          } else if (update.difficulties !== undefined) {
            row.getCell(12).value = update.difficulties;
          }
          if (update.recommendedRevisitId !== undefined) row.getCell(13).value = update.recommendedRevisitId;
          if (update.coveredAspects !== undefined) row.getCell(15).value = update.coveredAspects.join(", ");
          if (update.facetPlan !== undefined) row.getCell(17).value = update.facetPlan.join("\n");
          if (update.coveredAspectsAdd && update.coveredAspectsAdd.length > 0) {
            const current = parseAspectList(cellText(row.getCell(15)));
            const merged = mergeAspects(current, update.coveredAspectsAdd);
            if (merged.length !== current.length) row.getCell(15).value = merged.join(", ");
          }

          if (update.difficultiesAdd) {
            const note = [cellText(row.getCell(12)).trim(), update.difficultiesAdd.trim()].filter(Boolean).join("; ");
            row.getCell(12).value = note.slice(-600);
          }

          // What follows is decided by the app, not by a model. The score is the share of the topic's parts the student has
          // confirmed (a quiz passed or an exercise accepted). The topic closes only when the student has reached its end
          // (closeIfReady) and the parts are done: the same gate a model's "completed" had to pass, without depending on a model
          // remembering to ask for it.
          if (update.partScores && update.partScores.length > 0) {
            let scores = parsePartScores(cellText(row.getCell(18)));
            for (const s of update.partScores) scores = mergePartScore(scores, s.part, s.kind, s.score);
            row.getCell(18).value = formatPartScores(scores);
          }
          const planText = cellText(row.getCell(17));
          const aspects = topicAspects(cellText(row.getCell(4)), planText.split("\n"));
          const confirmedNow = parseAspectList(cellText(row.getCell(16)));
          // The topic's score: the mean score of its parts, as a percentage. A part with scores counts by them; a confirmed part with none
          // (marked by hand in the file) counts as 10; a part with neither as 0.
          if (update.score === undefined && (update.confirmedAspectsAdd || update.partScores) && aspects.length > 0) {
            const scores = parsePartScores(cellText(row.getCell(18)));
            const key = (a: string) => Object.keys(scores).find((k) => k.toLowerCase() === a.toLowerCase());
            const total = aspects.reduce(
              (sum, a) => sum + (partScoreValue(scores[key(a) ?? ""]) ?? (hasAspect(confirmedNow, a) ? 10 : 0)),
              0
            );
            row.getCell(9).value = Math.round((total / aspects.length) * 10);
          }
          if (
            update.closeIfReady &&
            revisitParts.length === 0 &&
            normalizeStatus(cellText(row.getCell(8))) !== "completed" &&
            !update.status &&
            planText.trim() !== ""
          ) {
            const verdict = checkCompletionGate({
              finalAttempts: cellNumber(row.getCell(10), 0),
              englishProfile,
              subtopic: cellText(row.getCell(4)),
              facetPlanText: planText,
              coveredText: cellText(row.getCell(15)),
              confirmedAspects: confirmedNow,
            });
            if (verdict.allowed) {
              row.getCell(8).value = "completed";
              results[updateIndex].autoCompleted = true;
              logEvent(`updateProgress: topic ${update.id} for ${slug} completed — every part explained and confirmed`, "success");
            }
          }
        });
      }
    }

    await atomicWriteWorkbook(workbook, filePath);
  });
  return results;
}
