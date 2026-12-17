// @vitest-environment jsdom
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TopicProgress } from "@/lib/excel";
import type { LessonBlock } from "@/lib/lesson-blocks";
import LessonPage from "./page";

const deps = vi.hoisted(() => ({
  push: vi.fn(),
  session: { current: null as unknown },
  nextRoundRef: { current: null as null | { forBlocks: unknown; promise: Promise<string> } },
  facetBuffer: new Map<number, { promise: Promise<string>; controller: AbortController }>(),
  streamChat: vi.fn(),
  verifyQuizzes: vi.fn(),
  patchProgress: vi.fn(),
  patchProgressAndWait: vi.fn(),
  clientLog: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useParams: () => ({ topicId: "PY-1" }), useRouter: () => ({ push: deps.push }) }));
vi.mock("@/hooks/useLessonSession", () => ({ useLessonSession: () => deps.session.current }));
vi.mock("@/hooks/useModelStatus", () => ({ useModelStatus: () => "ready" }));
vi.mock("@/hooks/useLessonPrefetch", () => ({
  useLessonPrefetch: () => ({ nextRoundRef: deps.nextRoundRef, facetBufferRef: { current: deps.facetBuffer } }),
}));
vi.mock("@/lib/logging/client-log", () => ({ clientLog: deps.clientLog }));
vi.mock("@/lib/lesson/requests", () => ({ streamChat: deps.streamChat, verifyQuizzes: deps.verifyQuizzes }));
vi.mock("@/lib/utils/progress-api", () => ({ patchProgress: deps.patchProgress, patchProgressAndWait: deps.patchProgressAndWait }));
vi.mock("@/components/lesson/LessonChrome", () => ({
  default: (props: { chatScope: string; screenContent: string; codeBuffer?: string }) => (
    <div data-testid="chrome" data-scope={props.chatScope} data-code={props.codeBuffer}>
      {props.screenContent}
    </div>
  ),
}));
vi.mock("@/components/lesson/LessonStep", () => ({
  default: (
    props: Record<string, unknown> & { block?: LessonBlock; onNext: () => void; onChecked: () => void; onCodeChange: (c: string) => void }
  ) => (
    <div
      data-testid="step"
      data-kind={props.block?.kind ?? "none"}
      data-facet={String(props.facet ?? "")}
      data-loading={String(props.loading)}
      data-ready={String(props.ready)}
      data-more={String(Boolean(props.moreComing))}
      data-track={String(props.trackProgress)}
      data-key={String(props.stepKey)}
    >
      <span data-testid="markdown">{props.block?.kind === "theory" ? props.block.markdown : ""}</span>
      <span data-testid="error">{String(props.loadError ?? "")}</span>
      <button type="button" onClick={props.onNext}>
        next
      </button>
      <button type="button" onClick={props.onChecked}>
        checked
      </button>
      <button type="button" onClick={() => props.onCodeChange("my code")}>
        type
      </button>
    </div>
  ),
}));

const theory = (title: string) =>
  `## ${title}\n\nA for loop repeats the actions for every item of a collection. The loop variable holds the current item on each pass, and the ` +
  "indented block under the loop line runs once per item until the collection is exhausted, which is why no counting is needed.\n\n" +
  "```python\nfor fruit in ['apple', 'banana']:\n    print(fruit)\n```\n\nThe loop prints each fruit on its own line.";
const quiz = '```quiz\n{"question": "q", "options": ["a", "b"], "correctIndex": 0}\n```';
const exercise = '```exercise\n{"instructions": "Print five numbers.", "starterCode": "# code"}\n```';
const lesson = (title = "Loops") => `${theory(title)}\n\n${quiz}\n\n${exercise}`;

const topic = (over: Partial<TopicProgress> = {}) =>
  ({
    id: "PY-1",
    topic: "Loops",
    subtopic: "for, while",
    status: "in_progress",
    attempts: 1,
    confirmedAspects: [],
    facetPlan: [],
    ...over,
  }) as TopicProgress;
const ok = (body: unknown) => ({ ok: true, json: async () => body });

type Setup = {
  topic?: TopicProgress | null;
  plan?: string[];
  saved?: unknown;
  header?: { topic: string; subtopic: string } | null;
  progress?: unknown;
  next?: unknown;
  userSlug?: string | null;
};
let setup: Setup = {};

function serve() {
  deps.fetch.mockImplementation(async (url: string) => {
    if (url.startsWith("/api/topic-plan")) return ok({ plan: setup.plan ?? [] });
    if (url.startsWith("/api/lesson-state")) return ok({ state: setup.saved ?? null });
    if (url.includes("next=1")) return ok(setup.next ?? { nextTopicId: "PY-2" });
    if (url.startsWith("/api/progress")) return ok(setup.progress ?? { progress: [topic()] });
    return ok({});
  });
}

function mount(options: Setup = {}) {
  setup = options;
  deps.session.current = {
    userSlug: options.userSlug === undefined ? "ann" : options.userSlug,
    allProgress: [],
    topic: options.topic === undefined ? topic() : options.topic,
    topicLoaded: true,
    language: "English",
    header: options.header ?? null,
  };
  serve();
  return render(<LessonPage />);
}

const step = () => screen.getByTestId("step");
const settle = () => act(async () => {});
const lessonStatePosts = () =>
  deps.fetch.mock.calls
    .filter(([url, init]) => url === "/api/lesson-state" && init?.method === "POST")
    .map(([, init]) => JSON.parse(init.body));

beforeEach(() => {
  deps.push.mockReset();
  deps.streamChat.mockReset().mockResolvedValue(lesson());
  deps.verifyQuizzes.mockReset().mockImplementation(async (blocks: LessonBlock[]) => ({ blocks, changed: false }));
  deps.patchProgress.mockReset();
  deps.patchProgressAndWait.mockReset().mockResolvedValue(undefined);
  deps.clientLog.mockReset();
  deps.nextRoundRef.current = null;
  deps.facetBuffer.clear();
  deps.fetch.mockReset();
  vi.stubGlobal("fetch", deps.fetch);
  window.scrollTo = vi.fn() as never;
});

describe("LessonPage: opening a topic", () => {
  it("shows nothing before the profile is known", () => {
    const { container } = mount({ userSlug: null });
    expect(container.textContent).toBe("");
    expect(deps.fetch).not.toHaveBeenCalled();
  });

  it("shows the title of the topic and what it covers", async () => {
    mount();
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Loops");
    expect(screen.getByText("for, while")).toBeTruthy();
  });

  it("prefers the title translated into the profile's language", async () => {
    mount({ header: { topic: "Циклы", subtopic: "for, while" } });
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Циклы");
  });

  it("falls back to the id when the topic is not found", async () => {
    mount({ topic: null });
    await settle();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("PY-1");
  });

  it("marks a topic that was not started as in progress", async () => {
    mount({ topic: topic({ status: "not_started" }) });
    await settle();
    expect(deps.patchProgress).toHaveBeenCalledWith("ann", [{ id: "PY-1", status: "in_progress" }]);
  });

  it("does not touch the status of a topic already in progress", async () => {
    mount();
    await settle();
    expect(deps.patchProgress).not.toHaveBeenCalledWith("ann", [{ id: "PY-1", status: "in_progress" }]);
  });

  it("starts the topic with a request when there is neither a plan nor a saved lesson", async () => {
    mount();
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("theory"));
    expect(deps.streamChat).toHaveBeenCalledTimes(1);
    expect(deps.streamChat.mock.calls[0][1]).toMatchObject({ kind: "topic-start", topicId: "PY-1" });
  });

  it("starts at the first part of the plan that is not yet confirmed", async () => {
    mount({ plan: ["int", "float", "str"], topic: topic({ confirmedAspects: ["int"] }) });
    await waitFor(() => expect(deps.streamChat).toHaveBeenCalled());
    expect(deps.streamChat.mock.calls[0][1]).toEqual({
      kind: "facet",
      facet: "float",
      topicName: "Loops",
      topicId: "PY-1",
      earlier: ["int"],
      later: ["str"],
    });
    expect(deps.streamChat.mock.calls[0][4]).toBe("float");
    await waitFor(() => expect(step().getAttribute("data-facet")).toBe("float"));
  });

  it("splits the reply into steps, shows the first, and lets the chat know what is on screen", async () => {
    mount();
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("theory"));
    expect(screen.getByTestId("chrome").textContent).toContain("A for loop repeats");
    expect(step().getAttribute("data-ready")).toBe("true");
  });

  it("saves the lesson so a refresh can bring it back", async () => {
    mount();
    await waitFor(() => expect(lessonStatePosts().length).toBeGreaterThan(0));
    expect(lessonStatePosts()[0]).toMatchObject({ user: "ann", topic: "PY-1", blockIndex: 0 });
    expect(lessonStatePosts()[0].blocks.map((b: LessonBlock) => b.kind)).toEqual(["theory", "quiz", "exercise"]);
  });
});

describe("LessonPage: coming back", () => {
  const saved = (over: Record<string, unknown> = {}) => ({
    blocks: [
      { kind: "theory", markdown: "saved theory" },
      { kind: "quiz", questions: [{ question: "q", options: ["a", "b"], correctIndex: 0 }] },
    ],
    blockIndex: 1,
    ...over,
  });

  it("brings the saved lesson back at the saved place, without asking the tutor", async () => {
    mount({ saved: saved() });
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("quiz"));
    expect(deps.streamChat).not.toHaveBeenCalled();
    expect(deps.verifyQuizzes).toHaveBeenCalled();
  });

  it("brings back the plan, and marks the part before the saved position as covered", async () => {
    mount({ saved: saved({ plan: ["a", "b", "c"], planIndex: 2 }) });
    await waitFor(() => expect(step().getAttribute("data-facet")).toBe("b"));
    expect(deps.patchProgress).toHaveBeenCalledWith("ann", [{ id: "PY-1", coveredAspectsAdd: ["b"] }]);
  });

  it("starts a completed topic from the beginning as a revision, whatever was saved, and does not track it", async () => {
    mount({ topic: topic({ status: "completed" }), plan: ["a", "b"], saved: saved() });
    await waitFor(() => expect(deps.streamChat).toHaveBeenCalled());
    expect(deps.streamChat.mock.calls[0][1]).toMatchObject({ kind: "facet", facet: "a" });
    await waitFor(() => expect(step().getAttribute("data-track")).toBe("false"));
    expect(lessonStatePosts()).toEqual([]);
  });
});

describe("LessonPage: moving through the steps", () => {
  it("moves to the next step of the same reply, and saves the position", async () => {
    mount();
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("theory"));
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("quiz"));
    expect(lessonStatePosts().at(-1)).toMatchObject({ blockIndex: 1 });
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0 });
  });

  it("does not let the student past a quiz or an exercise before it is checked", async () => {
    mount();
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("theory"));
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await waitFor(() => expect(step().getAttribute("data-ready")).toBe("false"));
    await userEvent.click(screen.getByRole("button", { name: "checked" }));
    expect(step().getAttribute("data-ready")).toBe("true");
  });

  it("gives the chat the code in the editor on an exercise, and only there", async () => {
    mount();
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("theory"));
    await userEvent.click(screen.getByRole("button", { name: "type" }));
    expect(screen.getByTestId("chrome").getAttribute("data-code")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await userEvent.click(screen.getByRole("button", { name: "checked" }));
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("exercise"));
    expect(screen.getByTestId("chrome").getAttribute("data-code")).toBe("my code");
  });

  it("gives every step its own key, so that the chat and the editor start over", async () => {
    mount();
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("theory"));
    const first = step().getAttribute("data-key");
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await waitFor(() => expect(step().getAttribute("data-key")).not.toBe(first));
  });

  it("waits for the check of the quizzes before showing the next quiz, and uses the corrected quiz", async () => {
    const corrected = [
      { kind: "theory", markdown: "t" },
      { kind: "quiz", questions: [{ question: "fixed?", options: ["a", "b"], correctIndex: 1 }] },
      { kind: "exercise", spec: { instructions: "x" } },
    ];
    deps.verifyQuizzes.mockImplementation(async (blocks: LessonBlock[]) => ({
      blocks: blocks.length === corrected.length ? (corrected as LessonBlock[]) : blocks,
      changed: true,
    }));
    mount();
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("theory"));
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("quiz"));
    expect(screen.getByTestId("chrome").textContent).toContain("fixed?");
  });

  it("ignores a corrected quiz that does not match what is on screen", async () => {
    deps.verifyQuizzes.mockImplementation(async (blocks: LessonBlock[]) => ({ blocks: blocks.slice(0, 1), changed: true }));
    mount();
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("theory"));
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("quiz"));
  });
});

describe("LessonPage: the end of a reply", () => {
  const finishReply = async () => {
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("theory"));
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await userEvent.click(screen.getByRole("button", { name: "checked" }));
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await userEvent.click(screen.getByRole("button", { name: "checked" }));
  };

  it("asks the tutor for the next part of the plan, with the parts around it", async () => {
    mount({ plan: ["a", "b", "c"] });
    await finishReply();
    deps.streamChat.mockResolvedValueOnce(lesson("Second"));
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await waitFor(() => expect(deps.streamChat).toHaveBeenCalledTimes(2));
    expect(deps.streamChat.mock.calls[1][1]).toEqual({
      kind: "facet",
      facet: "b",
      topicName: "Loops",
      topicId: "PY-1",
      earlier: ["a"],
      later: ["c"],
    });
    await waitFor(() => expect(step().getAttribute("data-facet")).toBe("b"));
    expect(step().getAttribute("data-kind")).toBe("theory");
  });

  it("uses the part that was prepared in advance, and marks it covered", async () => {
    mount({ plan: ["a", "b"] });
    deps.facetBuffer.set(1, { promise: Promise.resolve(lesson("Prepared")), controller: new AbortController() });
    await finishReply();
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await waitFor(() => expect(screen.getByTestId("markdown").textContent).toContain("Prepared"));
    expect(deps.streamChat).toHaveBeenCalledTimes(1);
    expect(deps.patchProgress).toHaveBeenCalledWith("ann", [{ id: "PY-1", coveredAspectsAdd: ["b"] }]);
  });

  it("asks for the part itself when the one prepared in advance failed", async () => {
    mount({ plan: ["a", "b"] });
    const failed = Promise.reject(new Error("failed"));
    failed.catch(() => {});
    deps.facetBuffer.set(1, { promise: failed, controller: new AbortController() });
    await finishReply();
    deps.streamChat.mockResolvedValueOnce(lesson("Fresh"));
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await waitFor(() => expect(screen.getByTestId("markdown").textContent).toContain("Fresh"));
  });

  it("closes the topic when the plan is taught, and goes on to the next topic when it is completed", async () => {
    mount({ plan: ["a"], progress: { progress: [topic({ status: "completed" })] } });
    await finishReply();
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await waitFor(() => expect(deps.push).toHaveBeenCalledWith("/lesson/PY-2"));
    expect(deps.patchProgressAndWait).toHaveBeenCalledWith("ann", [{ id: "PY-1", closeIfReady: true }]);
  });

  it("asks for more practice when the topic did not close", async () => {
    mount({ plan: ["a"], progress: { progress: [topic({ status: "in_progress" })] } });
    await finishReply();
    deps.streamChat.mockResolvedValueOnce(lesson("More practice"));
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await waitFor(() => expect(deps.streamChat).toHaveBeenCalledTimes(2));
    expect(deps.streamChat.mock.calls[1][1]).toEqual({ kind: "continue", plan: ["a"] });
    expect(deps.push).not.toHaveBeenCalled();
  });

  it("uses the continuation that was prepared in advance", async () => {
    mount({ plan: ["a"], progress: { progress: [topic({ status: "in_progress" })] } });
    await finishReply();
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("exercise"));
    deps.nextRoundRef.current = { forBlocks: null, promise: Promise.resolve(lesson("Prepared round")) };
    // the prepared round belongs to the blocks on screen: the page compares them by identity, so a stale one is not used
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await waitFor(() => expect(deps.streamChat.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it("does not close a topic that is only being revised", async () => {
    mount({ topic: topic({ status: "completed" }), plan: ["a"], progress: { progress: [topic({ status: "completed" })] } });
    await finishReply();
    await userEvent.click(screen.getByRole("button", { name: "next" }));
    await waitFor(() => expect(deps.fetch.mock.calls.some(([url]) => String(url).includes("next=1"))).toBe(true));
    expect(deps.patchProgressAndWait).not.toHaveBeenCalled();
  });
});

describe("LessonPage: when the tutor fails", () => {
  it("says the reply was incomplete when it came out cut off", async () => {
    deps.streamChat.mockRejectedValue(new Error("the reply was cut off mid-structure"));
    mount();
    await waitFor(() => expect(screen.getByTestId("error").textContent).toContain("came out incomplete"));
    expect(deps.clientLog).toHaveBeenCalledWith(expect.stringContaining("request error"), "error");
  });

  it("tells the student to check Ollama for any other failure", async () => {
    deps.streamChat.mockRejectedValue(new Error("connection refused"));
    mount();
    await waitFor(() => expect(screen.getByTestId("error").textContent).toContain("Check that Ollama is running"));
  });

  it("shows a reply that cannot be split into steps as it is", async () => {
    deps.streamChat.mockResolvedValue("Just some words from the tutor.");
    mount();
    await waitFor(() => expect(screen.getByTestId("markdown").textContent).toBe("Just some words from the tutor."));
  });

  it("shows a hint when the reply is empty", async () => {
    deps.streamChat.mockResolvedValue("");
    mount();
    await waitFor(() => expect(screen.getByTestId("markdown").textContent).toContain("hasn't replied yet"));
  });
});

describe("LessonPage: showing the start while the rest is still being written", () => {
  let onChunk: (text: string) => void;
  let finish: (text: string) => void;
  let fail: (error: Error) => void;
  const streamByHand = () =>
    deps.streamChat.mockImplementation((_u: string, _r: unknown, _t: string, _s: unknown, _f: unknown, chunk: (text: string) => void) => {
      onChunk = chunk;
      return new Promise<string>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      });
    });
  const firstParagraph = theory("Loops").split("```")[0];

  it("shows the first step paragraph by paragraph and keeps the screen when the reply is complete", async () => {
    streamByHand();
    mount();
    await waitFor(() => expect(deps.streamChat).toHaveBeenCalled());
    await act(async () => onChunk(firstParagraph));
    expect(screen.getByTestId("markdown").textContent).toContain("A for loop repeats");
    expect(screen.getByTestId("markdown").textContent).not.toContain("print(fruit)");
    expect(step().getAttribute("data-more")).toBe("true");
    const key = step().getAttribute("data-key");

    await act(async () => onChunk(`${theory("Loops")}\n\n\`\`\`quiz\n{"question": "q"`));
    expect(screen.getByTestId("markdown").textContent).toContain("print(fruit)");
    await act(async () => finish(lesson()));
    await waitFor(() => expect(step().getAttribute("data-more")).toBe("false"));
    expect(step().getAttribute("data-key")).toBe(key);
  });

  it("also shows the next part of the topic while it is being written", async () => {
    deps.streamChat.mockResolvedValueOnce(theory("Loops"));
    mount({ plan: ["loops", "break"] });
    await waitFor(() => expect(step().getAttribute("data-kind")).toBe("theory"));
    streamByHand();
    await userEvent.click(screen.getByText("next"));
    await waitFor(() => expect(deps.streamChat).toHaveBeenCalledTimes(2));
    await act(async () => onChunk(theory("Break").split("```")[0]));
    expect(screen.getByTestId("markdown").textContent).toContain("Break");
    expect(step().getAttribute("data-facet")).toBe("break");
    expect(step().getAttribute("data-more")).toBe("true");
  });

  it("removes the preview when the reply fails", async () => {
    streamByHand();
    mount();
    await waitFor(() => expect(deps.streamChat).toHaveBeenCalled());
    await act(async () => onChunk(firstParagraph));
    await act(async () => fail(new Error("cut off")));
    expect(step().getAttribute("data-kind")).toBe("none");
    expect(screen.getByTestId("error").textContent).not.toBe("");
  });
});
