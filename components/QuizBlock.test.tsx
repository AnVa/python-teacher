// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QuizQuestionSpec } from "@/lib/lesson-blocks";
import QuizBlock from "./QuizBlock";

const patch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/utils/progress-api", () => ({ patchProgress: patch }));
vi.mock("./Markdown", () => ({ default: ({ markdown }: { markdown: string }) => <pre data-testid="code">{markdown}</pre> }));

const single = (over: Partial<QuizQuestionSpec> = {}): QuizQuestionSpec => ({
  question: "Which is four?",
  options: ["three", "four", "five"],
  correctIndex: 1,
  explanation: "Four is four.",
  ...over,
});
const multiple = (): QuizQuestionSpec => ({
  type: "multiple",
  question: "Which are even?",
  options: ["one", "two", "three", "four"],
  correctIndexes: [1, 3],
});

const view = (questions: QuizQuestionSpec[], props: Partial<React.ComponentProps<typeof QuizBlock>> = {}) =>
  render(<QuizBlock questions={questions} userSlug="ann" topicId="PY-1" language="English" {...props} />);
const check = () => screen.getByRole("button", { name: "Check" });
const pick = (name: string) => userEvent.click(screen.getByRole("radio", { name }));
const tick = (name: string) => userEvent.click(screen.getByRole("checkbox", { name }));

beforeEach(() => patch.mockReset());

describe("QuizBlock: answering", () => {
  it("keeps Check disabled until every question has an answer", async () => {
    view([single(), single({ question: "Second?" })]);
    expect((check() as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getAllByRole("radio", { name: "four" })[0]);
    expect((check() as HTMLButtonElement).disabled).toBe(true);
    await userEvent.click(screen.getAllByRole("radio", { name: "four" })[1]);
    expect((check() as HTMLButtonElement).disabled).toBe(false);
  });

  it("numbers the questions only when there are several", () => {
    const { container, unmount } = view([single()]);
    expect(container.textContent).not.toContain("1. ");
    unmount();
    const several = view([single(), single({ question: "Second?" })]);
    expect(several.container.textContent).toContain("1. ");
    expect(several.container.textContent).toContain("2. ");
  });

  it("uses checkboxes and a hint for a question with several right answers, and needs at least one ticked", async () => {
    view([multiple()]);
    expect(screen.getByText("Select all that apply")).toBeTruthy();
    expect((check() as HTMLButtonElement).disabled).toBe(true);
    await tick("two");
    expect((check() as HTMLButtonElement).disabled).toBe(false);
    await tick("two");
    expect((check() as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows the code of a question and takes code written into the question text out of the heading", () => {
    view([single({ question: "What happens?\nx = 1\nprint(x)" })]);
    expect(screen.getByTestId("code").textContent).toBe("```python\nx = 1\nprint(x)\n```");
  });
});

describe("QuizBlock: checking", () => {
  it("tells the result, marks right and wrong and shows the explanations", async () => {
    view([single(), single({ question: "Second?", explanation: "Because." })]);
    await userEvent.click(screen.getAllByRole("radio", { name: "four" })[0]);
    await userEvent.click(screen.getAllByRole("radio", { name: "three" })[1]);
    await userEvent.click(check());
    expect(screen.getByText("Correct!")).toBeTruthy();
    expect(screen.getByText("Incorrect.")).toBeTruthy();
    expect(screen.getByText(/Result: 1 out of 2/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check" })).toBeNull();
    expect(screen.getAllByRole("radio").every((r) => (r as HTMLInputElement).disabled)).toBe(true);
  });

  it("is right for a multiple-choice question only when exactly the right options are ticked", async () => {
    const { unmount } = view([multiple()]);
    await tick("two");
    await tick("four");
    await userEvent.click(check());
    expect(screen.getByText("Correct!")).toBeTruthy();
    unmount();
    view([multiple()]);
    await tick("two");
    await userEvent.click(check());
    expect(screen.getByText("Incorrect.")).toBeTruthy();
  });

  it("tells the page how many answers were right", async () => {
    const onChecked = vi.fn();
    view([single()], { onChecked });
    await pick("four");
    await userEvent.click(check());
    expect(onChecked).toHaveBeenCalledWith(1, 1);
  });

  it("does not change the answers once checked", async () => {
    view([single()]);
    await pick("four");
    await userEvent.click(check());
    await userEvent.click(screen.getByRole("radio", { name: "three" }));
    expect((screen.getByRole("radio", { name: "four" }) as HTMLInputElement).checked).toBe(true);
  });

  it("keeps the questions it started with when the page sends other ones while the student answers", async () => {
    const { rerender } = view([single({ question: "First version?" })]);
    await pick("four");
    rerender(<QuizBlock questions={[single({ question: "Replaced version?" })]} userSlug="ann" topicId="PY-1" language="English" />);
    expect(screen.queryByText("Replaced version?")).toBeNull();
    expect(screen.getByText("First version?")).toBeTruthy();
  });

  it("writes in the language of the profile", async () => {
    view([single()], { language: "Spanish" });
    await pick("four");
    await userEvent.click(screen.getByRole("button", { name: "Comprobar" }));
    expect(screen.getByText("¡Correcto!")).toBeTruthy();
  });
});

describe("QuizBlock: progress", () => {
  it("counts the attempt and confirms the part when more than half of the answers are right", async () => {
    view([single(), single({ question: "Second?" })], { facet: "loops" });
    await userEvent.click(screen.getAllByRole("radio", { name: "four" })[0]);
    await userEvent.click(screen.getAllByRole("radio", { name: "four" })[1]);
    await userEvent.click(check());
    expect(patch).toHaveBeenCalledWith("ann", [
      { id: "PY-1", attemptsIncrement: 1, partScores: [{ part: "loops", kind: "quiz", score: 10 }], confirmedAspectsAdd: ["loops"] },
    ]);
  });

  it("does not confirm the part when only half are right, and notes what went wrong", async () => {
    view([single(), single({ question: "Second?" })], { facet: "loops" });
    await userEvent.click(screen.getAllByRole("radio", { name: "four" })[0]);
    await userEvent.click(screen.getAllByRole("radio", { name: "three" })[1]);
    await userEvent.click(check());
    const [, updates] = patch.mock.calls[0] as unknown as [string, Record<string, unknown>[]];
    expect(updates[0]).not.toHaveProperty("confirmedAspectsAdd");
    expect(updates[0]).toMatchObject({
      partScores: [{ part: "loops", kind: "quiz", score: 5 }],
      difficultiesAdd: "Quiz [loops], wrong: Second?",
    });
  });

  it("scores nothing for a quiz after the plan, and names it so in the note", async () => {
    view([single()]);
    await pick("three");
    await userEvent.click(check());
    const [, updates] = patch.mock.calls[0] as unknown as [string, Record<string, unknown>[]];
    expect(updates[0]).not.toHaveProperty("partScores");
    expect(updates[0].difficultiesAdd).toBe("Quiz [after the plan], wrong: Which is four?");
  });

  it("sends nothing when progress is not tracked", async () => {
    view([single()], { trackProgress: false });
    await pick("four");
    await userEvent.click(check());
    expect(patch).not.toHaveBeenCalled();
  });
});
