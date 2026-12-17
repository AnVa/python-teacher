// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Quiz from "./Quiz";

const patch = vi.hoisted(() => vi.fn());
vi.mock("@/lib/utils/progress-api", () => ({ patchProgress: patch }));
vi.mock("./Markdown", () => ({ default: ({ markdown }: { markdown: string }) => <pre data-testid="code">{markdown}</pre> }));

const spec = { question: "What is `2 + 2`?", options: ["3", "4", "5"], correctIndex: 1, explanation: "Because `2 + 2` is 4." };

beforeEach(() => patch.mockReset());

describe("Quiz", () => {
  it("shows the question with its code in backticks as code, and every option", () => {
    const { container } = render(<Quiz spec={spec} />);
    expect(container.querySelector("code")?.textContent).toBe("2 + 2");
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["3", "4", "5"]);
  });

  it("shows the code the question is about", () => {
    render(<Quiz spec={{ ...spec, code: "print(2 + 2)" }} />);
    expect(screen.getByTestId("code").textContent).toBe("```python\nprint(2 + 2)\n```");
  });

  it("says a right answer is right, with the explanation, and locks the options", async () => {
    render(<Quiz spec={spec} />);
    await userEvent.click(screen.getByRole("button", { name: "4" }));
    expect(screen.getByText("Correct!")).toBeTruthy();
    expect(screen.getByText(/Because/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "3" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says a wrong answer is wrong", async () => {
    render(<Quiz spec={spec} language="Russian" />);
    await userEvent.click(screen.getByRole("button", { name: "3" }));
    expect(screen.getByText("Неверно.")).toBeTruthy();
  });

  it("counts an attempt in the progress when it is told who and what", async () => {
    render(<Quiz spec={spec} userSlug="ann" topicId="PY-1" />);
    await userEvent.click(screen.getByRole("button", { name: "4" }));
    expect(patch).toHaveBeenCalledWith("ann", [{ id: "PY-1", attemptsIncrement: 1 }]);
  });

  it("counts nothing without a user or when tracking is off", async () => {
    const { unmount } = render(<Quiz spec={spec} topicId="PY-1" />);
    await userEvent.click(screen.getByRole("button", { name: "4" }));
    unmount();
    render(<Quiz spec={spec} userSlug="ann" topicId="PY-1" trackProgress={false} />);
    await userEvent.click(screen.getByRole("button", { name: "4" }));
    expect(patch).not.toHaveBeenCalled();
  });
});
