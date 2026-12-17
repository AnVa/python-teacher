// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { TopicProgress } from "@/lib/excel";
import TopicTree from "./TopicTree";

const row = (over: Partial<TopicProgress> & { id: string }): TopicProgress =>
  ({
    category: "Basics",
    topic: `Topic ${over.id}`,
    subtopic: "a, b",
    level: "beginner",
    prerequisites: [],
    officialDocsUrl: "",
    status: "not_started",
    score: 0,
    attempts: 0,
    lastReviewedAt: "",
    difficulties: "",
    recommendedRevisitId: "",
    priority: 1,
    coveredAspects: [],
    confirmedAspects: [],
    facetPlan: [],
    partScores: {},
    ...over,
  }) as TopicProgress;

describe("TopicTree", () => {
  it("groups topics by category, in priority order, with a link to each lesson", () => {
    render(
      <TopicTree progress={[row({ id: "B-2", priority: 2 }), row({ id: "A-1", priority: 1 }), row({ id: "C-1", category: "Data" })]} />
    );
    const links = screen.getAllByRole("link");
    expect(links.map((l) => l.getAttribute("href"))).toEqual(["/lesson/A-1", "/lesson/B-2", "/lesson/C-1"]);
    expect(screen.getByText("Basics")).toBeTruthy();
    expect(screen.getByText("Data")).toBeTruthy();
  });

  it("counts the completed topics of each category", () => {
    render(<TopicTree progress={[row({ id: "A-1", status: "completed" }), row({ id: "A-2" })]} />);
    expect(screen.getByText("1/2")).toBeTruthy();
  });

  it("shows the share of confirmed parts, and 100% for a completed topic", () => {
    render(
      <TopicTree
        progress={[
          row({ id: "A-1", status: "in_progress", confirmedAspects: ["a"] }),
          row({ id: "A-2", status: "completed" }),
          row({ id: "A-3" }),
        ]}
      />
    );
    expect(screen.getByText(/A-1 · 50%/)).toBeTruthy();
    expect(screen.getByText(/A-2 · 100%/)).toBeTruthy();
    expect(screen.getByText(/A-3 · 0%/)).toBeTruthy();
  });

  it("uses the facet plan for the share when there is one", () => {
    render(<TopicTree progress={[row({ id: "A-1", facetPlan: ["x", "y", "z", "w"], confirmedAspects: ["x"] })]} />);
    expect(screen.getByText(/A-1 · 25%/)).toBeTruthy();
  });

  it("writes the status in the language of the profile", () => {
    const { rerender } = render(<TopicTree progress={[row({ id: "A-1", status: "in_progress" })]} language="Russian" />);
    const link = screen.getByRole("link");
    expect(within(link).getByText("в процессе")).toBeTruthy();
    rerender(<TopicTree progress={[row({ id: "A-1", status: "needs_review" })]} language="Spanish" />);
    expect(within(screen.getByRole("link")).getByText("necesita repaso")).toBeTruthy();
  });

  it("shows nothing for an empty list", () => {
    const { container } = render(<TopicTree progress={[]} />);
    expect(container.textContent).toBe("");
  });
});
