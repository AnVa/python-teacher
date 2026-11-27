import type ExcelJS from "exceljs";

// Rule 5 of the system prompt (lib/langchain/agent.ts) requires at least two independent confirmations
// (a quiz + an exercise, or two separate exercises) before a topic can be considered mastered. The model
// does not always honor this — a real case: a topic was closed after a SINGLE attempt. See
// MIN_ATTEMPTS_FOR_COMPLETED in updateProgress below — a data-level guarantee on top of unreliable prompt
// compliance.
export const MIN_ATTEMPTS_FOR_COMPLETED = 2;

// Single source of truth for the Topics/Libraries sheet columns — this used to be a private list inside
// scripts/generate-workbook.ts, which meant adding a new column (see CoveredAspects below) required
// editing two places and risked drifting from the positional indices the rest of this file relies on
// (readProgress/updateProgress/addTopic read/write by column number, not by name — see the comment about
// losing column.key on read below). generate-workbook.ts and migrateUserSchema() below use this same array.
// `wrap: true` columns get wrapText alignment applied (see applyColumnWrapping() below) instead of letting
// long content spill visually past a fixed-width column — e.g. a long Subtopic/Docs URL/Difficulties/
// Covered aspects value used to just overflow into neighboring cells (or get truncated by them), which read
// as the column itself having stretched, even though `width` here never actually changes.
export const TOPIC_COLUMN_DEFS: { header: string; key: string; width: number; wrap?: boolean }[] = [
  { header: "ID", key: "id", width: 16 },
  { header: "Category", key: "category", width: 28 },
  { header: "Topic", key: "topic", width: 32 },
  { header: "Subtopic", key: "subtopic", width: 44, wrap: true },
  { header: "Level", key: "level", width: 14 },
  { header: "Prerequisites", key: "prerequisitesStr", width: 28, wrap: true },
  { header: "Docs URL", key: "officialDocsUrl", width: 50, wrap: true },
  { header: "Status", key: "status", width: 16 },
  { header: "Score (0-100)", key: "score", width: 14 },
  { header: "Attempts", key: "attempts", width: 10 },
  { header: "Last reviewed", key: "lastReviewedAt", width: 20 },
  { header: "Difficulties", key: "difficulties", width: 40, wrap: true },
  { header: "Revisit topic", key: "recommendedRevisitId", width: 18 },
  { header: "Priority", key: "priority", width: 12 },
  { header: "Covered aspects", key: "coveredAspects", width: 40, wrap: true },
  { header: "Confirmed aspects", key: "confirmedAspects", width: 40, wrap: true },
  // The topic's facet-by-facet teaching plan (lib/langchain/topic-plan.ts), one facet per line. Stored here
  // so Excel is the single source of truth for "where is the student in this topic": confirmedAspects holds
  // these exact titles, and the lesson resumes at the first plan facet not yet confirmed. Computed once on the
  // topic's first visit; editable by hand like every other column.
  { header: "Facet plan", key: "facetPlan", width: 44, wrap: true },
  // The scores (1-10) of the work on each part, one part per line: "any/all: quiz 8, exercise 5" (lib/excel/progress/part-scores.ts).
  { header: "Part scores", key: "partScores", width: 44, wrap: true },
];

// Applies wrapText alignment to every `wrap: true` column in TOPIC_COLUMN_DEFS, plus any other (key, width,
// wrap) columns the caller passes (e.g. SessionLog's Summary/Mistakes/Agent notes in
// scripts/generate-workbook.ts, which aren't topic columns so don't live in TOPIC_COLUMN_DEFS). Setting
// `column.alignment` in exceljs applies to the WHOLE column, including rows added later via addRow — so
// this only needs to run once per sheet, not per row. `vertical: "top"` keeps wrapped multi-line cells
// readable (centered vertical alignment on a tall wrapped cell looks odd) and matches the header row's own
// existing wrapText styling in generate-workbook.ts.
export function applyColumnWrapping(sheet: ExcelJS.Worksheet, columns: { key: string; wrap?: boolean }[]): void {
  for (const col of columns) {
    if (!col.wrap) continue;
    sheet.getColumn(col.key).alignment = { wrapText: true, vertical: "top" };
  }
}

// Single canonical list of Meta sheet fields with defaults — same idea as TOPIC_COLUMN_DEFS. Practical
// example: adding a new base profile field (e.g. "Learning language") is just adding it here, and
// migrateAllUsers() will add the missing row with its default value to every existing user on the next
// server start.
export const META_FIELD_DEFAULTS: { field: string; value: string }[] = [
  { field: "Student name", value: "" },
  { field: "Profile created at", value: "" },
  { field: "Overall level", value: "beginner" },
  { field: "Preferred pace", value: "medium" },
  { field: "Learning language", value: "English" },
  { field: "Current topic (ID)", value: "" },
  { field: "Last session", value: "" },
];

export interface TopicProgress {
  id: string;
  category: string;
  topic: string;
  subtopic: string;
  level: string;
  prerequisites: string[];
  officialDocsUrl: string;
  status: "not_started" | "in_progress" | "completed" | "needs_review";
  score: number;
  attempts: number;
  lastReviewedAt: string;
  difficulties: string;
  recommendedRevisitId: string;
  priority: number;
  // Persistent list of topic aspects (substrings of the subtopic field) that the model or heuristic
  // considered covered in the conversation with the student — see lib/topic-coverage.ts and
  // syncCoveredAspects() below. Used to live only in process memory (lost on restart); now written to
  // Excel, where the completion gate reads it.
  // Means ONLY "this facet was explained" — NOT that the student actually did a task for it (see
  // confirmedAspects below for that, a deliberately separate signal).
  coveredAspects: string[];
  // A STRICTER companion to coveredAspects: facets that actually had a real task (a quiz Check or an
  // exercise Check) run against them — not just explained. Found a real gap once the facet-by-facet flow
  // made coveredAspects precise (see docs/DECISIONS.md): a topic could reach `completed` with the required 2+
  // attempts concentrated on just ONE facet's quiz/exercise, while every other facet's coveredAspects
  // entry came from theory alone, never actually tested — the old attempts-count + coveredAspects gates
  // didn't catch this. markFacetsConfirmed() (below) is the merge-on-write counterpart to
  // markFacetsCovered(), driven by the SAME context.facet signal threaded through QuizBlock/ExerciseBlock's
  // own Check handlers (components/QuizBlock.tsx, components/ExerciseBlock.tsx) — client-side, data-level,
  // not reliant on the agent remembering to call a tool.
  confirmedAspects: string[];
  facetPlan: string[];
  // The best quiz and exercise scores (1-10) per part, by the part's title.
  partScores: Record<string, { quiz?: number; exercise?: number }>;
  sheet: "Topics" | "Libraries";
  rowNumber: number;
}

// Row numbers on the Meta sheet — must stay in sync with the order of META_FIELD_DEFAULTS above (row 1 is
// the header, row 2 is the first field, etc).
export const META_ROW_NAME = 2;

export const META_ROW_CREATED_AT = 3;

export const META_ROW_LEARNING_LANGUAGE = 5;

export const META_ROW_CURRENT_TOPIC = 6;

export const META_ROW_LAST_SESSION = 7;

export const TOPIC_SHEETS: Array<"Topics" | "Libraries"> = ["Topics", "Libraries"];
