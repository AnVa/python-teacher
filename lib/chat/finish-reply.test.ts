import { beforeEach, describe, expect, it, vi } from "vitest";
import { TRUNCATED_REPLY_MARKER } from "@/lib/chat/markers";
import { finishReply } from "./finish-reply";
import { newReply } from "./reply-stream";
import type { ChatRequest } from "./request";

vi.mock("@/lib/logging/activity-log", () => ({ logEvent: vi.fn() }));
vi.mock("@/lib/excel", () => ({ getUserLanguage: vi.fn(async () => "English") }));
const guard = vi.hoisted(() => ({ generateMissingExercise: vi.fn(), generateMissingQuiz: vi.fn() }));
vi.mock("@/lib/langchain/exercise-guard", () => guard);

const request = (over: Partial<ChatRequest> = {}): ChatRequest => ({
  user: "ann",
  topicId: "PY-1",
  facet: "loops",
  isLessonStep: true,
  isPrefetch: false,
  isFreeChat: false,
  isFacetExplanation: true,
  isExerciseReview: false,
  isLessonContinue: false,
  onlyTools: [],
  disableThinking: false,
  threadId: "t",
  logTag: "facet: loops",
  ...over,
});

const explanation =
  "A for loop repeats the actions for every item of a collection. The loop variable holds the current item on each pass, and the " +
  "indented block under the loop line runs once per item until the collection is exhausted, which is why no counting is needed.\n\n" +
  "```python\nfor fruit in ['apple', 'banana']:\n    print(fruit)\n```\n\nThe loop prints each fruit on its own line.";
const quiz = '```quiz\n{"question": "q", "options": ["a", "b"], "correctIndex": 0}\n```';
const exercise = '```exercise\n{"instructions": "Print five numbers.", "starterCode": "# code"}\n```';

const reply = (over: Partial<ReturnType<typeof newReply>>) => ({ ...newReply(), ...over });
const run = async (r: ReturnType<typeof newReply>, req = request()) => {
  const emitted: string[] = [];
  const text = await finishReply(r, req, "explain", (t) => emitted.push(t));
  return { text, emitted };
};

beforeEach(() => {
  guard.generateMissingExercise.mockReset().mockResolvedValue(null);
  guard.generateMissingQuiz.mockReset().mockResolvedValue(null);
});

describe("finishReply", () => {
  it("returns a complete step unchanged", async () => {
    const full = `${explanation}\n\n${quiz}\n\n${exercise}`;
    const { text, emitted } = await run(reply({ fullText: full }));
    expect(text).toBe(full);
    expect(emitted).toEqual([]);
    expect(guard.generateMissingExercise).not.toHaveBeenCalled();
  });

  it("discards a reply that is cut off in the middle of a code block and tells the page", async () => {
    const { text, emitted } = await run(reply({ fullText: `${explanation}\n\n\`\`\`python\nx = 1` }));
    expect(text).toBe("");
    expect(emitted).toEqual([TRUNCATED_REPLY_MARKER]);
  });

  it("discards a reply that ends on a heading with nothing after it", async () => {
    const { text } = await run(reply({ fullText: `${explanation}\n\n## Next section` }));
    expect(text).toBe("");
  });

  it("accepts a reply in which the model forgot to close the quiz before the exercise", async () => {
    const open = '```quiz\n{"question": "q", "options": ["a", "b"], "correctIndex": 0}\n';
    const { text } = await run(reply({ fullText: `${explanation}\n\n${open}\n${exercise}` }));
    expect(text).not.toBe("");
  });

  it("discards a reply with no closing block when the reasoning had one", async () => {
    const { text } = await run(reply({ fullText: explanation, fullReasoningText: `thinking\n\n${quiz}` }));
    expect(text).toBe("");
  });

  it("discards a facet step that explains nothing", async () => {
    const { text, emitted } = await run(reply({ fullText: `${quiz}\n\n${exercise}` }));
    expect(text).toBe("");
    expect(emitted).toEqual([TRUNCATED_REPLY_MARKER]);
  });

  it("uses a lesson that never left the reasoning channel", async () => {
    const draft = `## Loops\n\n${explanation}\n\n${quiz}\n\n${exercise}`;
    const { text, emitted } = await run(reply({ fullText: "", fullReasoningText: `Planning.\n\n${draft}` }));
    expect(text).toContain("A for loop repeats");
    expect(emitted.join("")).toContain("A for loop repeats");
  });

  it("does not take ordinary long thinking for a lesson", async () => {
    const { text } = await run(reply({ fullText: "", fullReasoningText: "I should think about this carefully. ".repeat(20) }));
    expect(text).toBe("");
  });

  it("appends a generated exercise and quiz when the step has none", async () => {
    guard.generateMissingExercise.mockResolvedValue(exercise);
    guard.generateMissingQuiz.mockResolvedValue(quiz);
    const { text, emitted } = await run(reply({ fullText: explanation }));
    expect(text).toContain("```exercise");
    expect(text).toContain("```quiz");
    expect(emitted).toHaveLength(2);
  });

  it("keeps the step when generating the missing block fails", async () => {
    const { text } = await run(reply({ fullText: explanation }));
    expect(text).toBe(explanation);
  });

  it("generates nothing for a review or the free chat", async () => {
    const { text } = await run(
      reply({ fullText: "Your solution is correct." }),
      request({ isFacetExplanation: false, isExerciseReview: true })
    );
    expect(text).toBe("Your solution is correct.");
    expect(guard.generateMissingExercise).not.toHaveBeenCalled();
  });

  it("leaves a reply alone when a repetition loop was already cut", async () => {
    const { text } = await run(reply({ fullText: "Cut here", repetitionDetected: true }));
    expect(text).toBe("Cut here");
    expect(guard.generateMissingExercise).not.toHaveBeenCalled();
  });

  it("removes a planning preamble", async () => {
    const { text } = await run(reply({ fullText: `I must explain the facet now.\n\n${explanation}\n\n${quiz}\n\n${exercise}` }));
    expect(text).not.toContain("I must explain");
  });
});
