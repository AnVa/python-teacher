import type ExcelJS from "exceljs";
import { TOPIC_COLUMN_DEFS } from "../schema";

// Cell validations for the Topics/Libraries sheets — the file is hand-editable, and these cells drive progress
// tracking, so a typo must not silently break it. Shared by the master generator (scripts/generate-workbook.ts)
// and the per-profile layout step below, so the master and every profile always carry the same rules.
export const VALIDATION_LAST_ROW = 310;

export function applyTopicValidations(sheet: ExcelJS.Worksheet): void {
  // Start from a clean slate: a file read from disk already carries its validations, and adding the same rules
  // again would duplicate them on every run.
  (sheet as unknown as { dataValidations: { model: Record<string, unknown> } }).dataValidations.model = {};
  const validate = (key: string, rule: ExcelJS.DataValidation) => {
    // Column by position in TOPIC_COLUMN_DEFS (not by sheet key — files read back from disk have no keys).
    const index = TOPIC_COLUMN_DEFS.findIndex((d) => d.key === key);
    const letter = sheet.getColumn(index + 1).letter;
    // exceljs supports ranged validations at runtime, but its published typings omit the property.
    (sheet as unknown as { dataValidations: { add(ref: string, rule: ExcelJS.DataValidation): void } }).dataValidations.add(
      `${letter}2:${letter}${VALIDATION_LAST_ROW}`,
      rule
    );
  };
  validate("status", {
    type: "list",
    allowBlank: true,
    formulae: ['"not_started,in_progress,completed,needs_review"'],
    showErrorMessage: true,
    errorTitle: "Invalid status",
    error: "Use one of: not_started, in_progress, completed, needs_review",
  });
  validate("level", {
    type: "list",
    allowBlank: true,
    formulae: ['"beginner,intermediate,advanced"'],
    showErrorMessage: true,
    error: "Use one of: beginner, intermediate, advanced",
  });
  validate("score", {
    type: "whole",
    operator: "between",
    allowBlank: true,
    formulae: [0, 100],
    showErrorMessage: true,
    error: "Score must be a whole number from 0 to 100",
  });
  validate("attempts", {
    type: "whole",
    operator: "greaterThanOrEqual",
    allowBlank: true,
    formulae: [0],
    showErrorMessage: true,
    error: "Attempts must be a whole number, 0 or more",
  });
  validate("priority", {
    type: "whole",
    operator: "greaterThanOrEqual",
    allowBlank: true,
    formulae: [1],
    showErrorMessage: true,
    error: "Priority must be a whole number, 1 or more",
  });
}
