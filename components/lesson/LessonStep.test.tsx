// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { LessonBlock } from "@/lib/lesson-blocks";
import LessonStep from "./LessonStep";

vi.mock("@/components/LessonContent", () => ({
  default: ({ markdown }: { markdown: string }) => <div data-testid="content">{markdown}</div>,
}));
vi.mock("@/components/QuizBlock", () => ({
  default: (props: { questions: unknown[]; facet?: string; trackProgress: boolean }) => (
    <div data-testid="quizblock" data-facet={props.facet} data-track={String(props.trackProgress)}>
      {props.questions.length} questions
    </div>
  ),
}));
vi.mock("@/components/ExerciseBlock", () => ({
  default: (props: { spec: { instructions: string }; facet?: string }) => (
    <div data-testid="exercise" data-facet={props.facet}>
      {props.spec.instructions}
    </div>
  ),
}));

const theory: LessonBlock = { kind: "theory", markdown: "Some theory" };
const quiz: LessonBlock = { kind: "quiz", questions: [{ question: "q", options: ["a", "b"], correctIndex: 0 }], intro: "Check yourself:" };
const exercise: LessonBlock = { kind: "exercise", spec: { instructions: "Print 5." }, intro: "Practice:" };

const view = (props: Partial<React.ComponentProps<typeof LessonStep>> = {}) =>
  render(
    <LessonStep
      block={theory}
      loading={false}
      loadError={null}
      modelState="ready"
      userSlug="ann"
      topicId="PY-1"
      language="English"
      stepKey="k1"
      facet="loops"
      ready
      onCodeChange={() => {}}
      onChecked={() => {}}
      onNext={() => {}}
      {...props}
    />
  );

describe("LessonStep: what is on screen", () => {
  it("shows theory", () => {
    view();
    expect(screen.getByTestId("content").textContent).toBe("Some theory");
  });

  it("shows a quiz with its lead-in, for the facet", () => {
    view({ block: quiz });
    expect(screen.getByTestId("content").textContent).toBe("Check yourself:");
    expect(screen.getByTestId("quizblock").getAttribute("data-facet")).toBe("loops");
    expect(screen.getByTestId("quizblock").getAttribute("data-track")).toBe("true");
  });

  it("shows an exercise with its lead-in", () => {
    view({ block: exercise });
    expect(screen.getByTestId("content").textContent).toBe("Practice:");
    expect(screen.getByTestId("exercise").textContent).toBe("Print 5.");
  });

  it("passes on that progress is not tracked", () => {
    view({ block: quiz, trackProgress: false });
    expect(screen.getByTestId("quizblock").getAttribute("data-track")).toBe("false");
  });
});

describe("LessonStep: waiting", () => {
  it("says the material is being prepared, and shows nothing else, while loading", () => {
    view({ loading: true });
    expect(screen.getByText("The tutor is preparing the material...")).toBeTruthy();
    expect(screen.queryByTestId("content")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows the same while there is no block yet and no error", () => {
    view({ block: undefined });
    expect(screen.getByText("The tutor is preparing the material...")).toBeTruthy();
  });

  it("says the model is loading, in the profile's language", () => {
    view({ loading: true, modelState: "loading", language: "Spanish" });
    expect(screen.queryByText("The tutor is preparing the material...")).toBeNull();
    expect(screen.getByText(/se está despertando/)).toBeTruthy();
  });

  it("warns when Ollama is not running", () => {
    view({ loading: true, modelState: "down" });
    expect(screen.getByText(/Ollama/)).toBeTruthy();
  });

  it("shows an error instead of the spinner", () => {
    view({ block: undefined, loadError: "The reply was cut off" });
    expect(screen.getByText("The reply was cut off")).toBeTruthy();
    expect(screen.queryByText("The tutor is preparing the material...")).toBeNull();
  });
});

describe("LessonStep: moving on", () => {
  it("goes to the next step with the button", async () => {
    const onNext = vi.fn();
    view({ onNext });
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("does not let the student go on before the check, and says why", () => {
    view({ ready: false });
    const button = screen.getByRole("button", { name: "Next" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.title).toBe("Complete the check above first");
  });

  it("shows that the rest is being prepared instead of the button while more is coming", () => {
    view({ moreComing: true });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Preparing the rest of the lesson...")).toBeTruthy();
  });

  it("has no button without a step", () => {
    view({ block: undefined });
    expect(screen.queryByRole("button")).toBeNull();
  });
});
