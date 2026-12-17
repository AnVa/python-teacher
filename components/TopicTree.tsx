"use client";

import Link from "next/link";
import type { TopicProgress } from "@/lib/excel";
import { hasAspect, topicAspects } from "@/lib/excel/progress/aspects";
import { t, type UiStringKey } from "@/lib/i18n";

// Status codes come from the Excel progress sheet; the maps below turn them into a localized label and a color.
const STATUS_LABEL_KEY: Record<string, UiStringKey> = {
  not_started: "notStarted",
  in_progress: "inProgress",
  completed: "completedStatus",
  needs_review: "needsReview",
};

const STATUS_COLOR: Record<string, string> = {
  not_started: "#555",
  in_progress: "#d97706",
  completed: "#16a34a",
  needs_review: "#dc2626",
};

// How far the student is in a topic, in percent: a completed topic is 100; otherwise the share of its parts that are confirmed
// (a quiz passed or an exercise accepted), the same number the score is computed from.
function topicPercent(r: TopicProgress): number {
  if (r.status === "completed") return 100;
  const aspects = topicAspects(r.subtopic, r.facetPlan);
  if (aspects.length === 0) return 0;
  return Math.round((aspects.filter((a) => hasAspect(r.confirmedAspects, a)).length / aspects.length) * 100);
}

// Topic/category/subtopic names themselves are left in English here (translating all ~140 curriculum
// entries for this drawer isn't worth the extra Ollama calls) — only the status labels are localized.
export default function TopicTree({ progress, language = "English" }: { progress: TopicProgress[]; language?: string }) {
  // Grouped by category in first-seen order; rows inside a category are sorted by curriculum priority.
  const categories = Array.from(new Set(progress.map((p) => p.category)));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {categories.map((category) => {
        const rows = progress.filter((p) => p.category === category).sort((a, b) => a.priority - b.priority);
        // Completed count drives both the "n/m" label and the progress bar width.
        const completed = rows.filter((r) => r.status === "completed").length;
        return (
          <div key={category}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
              <strong>{category}</strong>
              <span style={{ color: "var(--muted)", fontSize: 14 }}>
                {completed}/{rows.length}
              </span>
            </div>
            <div style={{ background: "var(--border-color)", borderRadius: 4, height: 6, overflow: "hidden", marginBottom: 8 }}>
              <div
                style={{
                  width: `${rows.length ? (completed / rows.length) * 100 : 0}%`,
                  background: "#16a34a",
                  height: "100%",
                }}
              />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {rows.map((r) => (
                <Link
                  key={r.id}
                  href={`/lesson/${r.id}`}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 12,
                    padding: "6px 10px",
                    borderRadius: 6,
                    border: "1px solid var(--border-color)",
                    textDecoration: "none",
                    color: "inherit",
                  }}
                >
                  <span style={{ minWidth: 0 }}>
                    {/* The topic id on its own line above the name, very small: it is how a topic is referred to in the Excel file
                        and in the logs. */}
                    <span
                      style={{ display: "block", color: "var(--muted)", fontSize: 9, opacity: 0.7, letterSpacing: 0.2, lineHeight: 1.3 }}
                    >
                      {r.id} · {topicPercent(r)}%
                    </span>
                    {r.topic} <span style={{ color: "#777", fontSize: 13 }}>({r.subtopic})</span>
                  </span>
                  <span style={{ color: STATUS_COLOR[r.status] ?? "var(--muted)", fontSize: 13, whiteSpace: "nowrap", flexShrink: 0 }}>
                    {STATUS_LABEL_KEY[r.status] ? t(STATUS_LABEL_KEY[r.status], language) : r.status}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
