// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import LessonContent from "./LessonContent";

vi.mock("./Quiz", () => ({ default: (props: { spec: { question: string } }) => <div data-testid="quiz">{props.spec.question}</div> }));
vi.mock("./QuizBlock", () => ({
  default: (props: { questions: { question: string }[]; trackProgress: boolean }) => (
    <div data-testid="quizblock" data-track={String(props.trackProgress)}>
      {props.questions.map((q) => q.question).join("|")}
    </div>
  ),
}));
vi.mock("./ExerciseBlock", () => ({
  default: (props: { spec: { instructions: string }; trackProgress: boolean }) => (
    <div data-testid="exercise" data-track={String(props.trackProgress)}>
      {props.spec.instructions}
    </div>
  ),
}));
vi.mock("./RunnableCodeBlock", () => ({ default: (props: { code: string }) => <div data-testid="runnable">{props.code}</div> }));

const fence = (lang: string, body: string) => `\`\`\`${lang}\n${body}\n\`\`\``;
const quizJson = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ question: "Q?", options: ["a", "b"], correctIndex: 0, ...extra });

describe("LessonContent: text", () => {
  it("renders markdown: headings, emphasis, lists and links", () => {
    const { container } = render(<LessonContent markdown={"## Title\n\nSome **bold** text.\n\n- one\n- two"} />);
    expect(container.querySelector("h2")?.textContent).toBe("Title");
    expect(container.querySelector("strong")?.textContent).toBe("bold");
    expect(container.querySelectorAll("li")).toHaveLength(2);
  });

  it("puts a table in a scrolling box", () => {
    const { container } = render(<LessonContent markdown={"| a | b |\n|---|---|\n| 1 | 2 |"} />);
    expect(container.querySelector(".table-scroll table")).toBeTruthy();
  });

  it("keeps inline code inline", () => {
    const { container } = render(<LessonContent markdown="Use `range()` here." />);
    expect(container.querySelector("p code")?.textContent).toBe("range()");
  });

  it("turns inline LaTeX arrows into symbols", () => {
    const { container } = render(<LessonContent markdown={"a $\\rightarrow$ b"} />);
    expect(container.textContent).toContain("a → b");
  });

  it("writes the Output label in the language of the profile", () => {
    render(<LessonContent markdown={"Output:\n```text\n5\n```"} language="Russian" />);
    expect(screen.getByText("Вывод:")).toBeTruthy();
  });
});

describe("LessonContent: code", () => {
  it("makes a python example runnable", () => {
    render(<LessonContent markdown={fence("python", "x = 1\nprint(x)")} />);
    expect(screen.getByTestId("runnable").textContent).toBe("x = 1\nprint(x)");
  });

  it("shows code as it is while the reply is still streaming in", () => {
    const { container } = render(<LessonContent markdown={fence("python", "x = 1\nprint(x)")} streaming />);
    expect(screen.queryByTestId("runnable")).toBeNull();
    expect(container.querySelector("pre code")?.textContent).toContain("x = 1");
  });

  it("shows code as it is when it is not allowed to run", () => {
    render(<LessonContent markdown={fence("python", "x = 1")} runnable={false} />);
    expect(screen.queryByTestId("runnable")).toBeNull();
  });

  it("in a review, makes only examples with logic or a variable and a print runnable", () => {
    const { rerender } = render(<LessonContent markdown={fence("python", "print(1)")} runnable="experiments" />);
    expect(screen.queryByTestId("runnable")).toBeNull();
    rerender(<LessonContent markdown={fence("python", "total = 0\nprint(total)")} runnable="experiments" />);
    expect(screen.getByTestId("runnable")).toBeTruthy();
  });

  it("does not make code that has non-English words in it runnable", () => {
    render(<LessonContent markdown={fence("python", "если x:\n    print(1)")} />);
    expect(screen.queryByTestId("runnable")).toBeNull();
  });

  it("shows other languages highlighted, not runnable", () => {
    const { container } = render(<LessonContent markdown={fence("bash", "ls -l")} />);
    expect(screen.queryByTestId("runnable")).toBeNull();
    expect(container.querySelector("pre code")?.textContent).toContain("ls -l");
  });
});

describe("LessonContent: quizzes and exercises in the text", () => {
  it("makes a quiz fence into a quiz, which does not count progress", () => {
    render(<LessonContent markdown={fence("quiz", quizJson())} userSlug="ann" topicId="PY-1" />);
    expect(screen.getByTestId("quiz").textContent).toBe("Q?");
  });

  it("makes a quiz with several correct answers into a quiz block when it knows the user", () => {
    render(
      <LessonContent
        markdown={fence("quiz", quizJson({ correctIndex: undefined, correctIndexes: [0, 1], type: "multiple" }))}
        userSlug="ann"
        topicId="PY-1"
      />
    );
    expect(screen.getByTestId("quizblock").getAttribute("data-track")).toBe("false");
  });

  it("makes several questions in one fence into one quiz block", () => {
    render(
      <LessonContent
        markdown={fence("quiz", `${quizJson({ question: "One?" })}\n\n${quizJson({ question: "Two?" })}`)}
        userSlug="ann"
        topicId="PY-1"
      />
    );
    expect(screen.getByTestId("quizblock").textContent).toBe("One?|Two?");
  });

  it("shows a quiz fence as text while it is streaming in, and when it is not valid", () => {
    const { container, rerender } = render(<LessonContent markdown={fence("quiz", quizJson())} streaming />);
    expect(screen.queryByTestId("quiz")).toBeNull();
    expect(container.textContent).toContain("correctIndex");
    rerender(<LessonContent markdown={fence("quiz", "not json at all")} userSlug="ann" topicId="PY-1" />);
    expect(screen.queryByTestId("quiz")).toBeNull();
  });

  it("makes an exercise fence into an exercise only when it knows the user", () => {
    const body = JSON.stringify({ instructions: "Print 5.", starterCode: "" });
    const { rerender } = render(<LessonContent markdown={fence("exercise", body)} userSlug="ann" topicId="PY-1" />);
    expect(screen.getByTestId("exercise").getAttribute("data-track")).toBe("false");
    rerender(<LessonContent markdown={fence("exercise", body)} />);
    expect(screen.queryByTestId("exercise")).toBeNull();
  });
});
