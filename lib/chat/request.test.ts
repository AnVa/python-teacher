import { describe, expect, it } from "vitest";
import { classifyRequest } from "./request";
import type { ChatRequestBody } from "./types";

const body = (context?: ChatRequestBody["context"]): ChatRequestBody => ({ user: "ann", message: "hi", context });

describe("classifyRequest", () => {
  it("treats a message without context as a general chat", () => {
    const r = classifyRequest(body());
    expect(r).toMatchObject({
      threadId: "ann:general",
      logTag: "general",
      isFreeChat: false,
      isLessonContinue: false,
      onlyTools: undefined,
    });
  });

  it("treats a facet request as the explanation of one part, with no tools", () => {
    const r = classifyRequest(body({ topicId: "PY-1", facet: "loops", isLessonStep: true }));
    expect(r).toMatchObject({
      isFacetExplanation: true,
      isExerciseReview: false,
      isLessonContinue: false,
      onlyTools: [],
      threadId: "ann:PY-1#loops",
      logTag: "facet: loops",
      isLessonStep: true,
    });
  });

  it("treats a request with the topic but no facet and no code as the continuation of the lesson", () => {
    const r = classifyRequest(body({ topicId: "PY-1" }));
    expect(r).toMatchObject({ isLessonContinue: true, isFacetExplanation: false, onlyTools: [], threadId: "ann:PY-1" });
  });

  it("treats code in the editor with a facet as a review of the exercise", () => {
    const r = classifyRequest(body({ topicId: "PY-1", facet: "loops", codeBuffer: "print(1)" }));
    expect(r.isExerciseReview).toBe(true);
    expect(r.isFacetExplanation).toBe(false);
    expect(r.onlyTools).toEqual([]);
  });

  it("treats an explicit review payload as a review even without a facet (an exercise after the plan)", () => {
    const r = classifyRequest(body({ topicId: "PY-1", exerciseReview: { task: "t", inputs: [], language: "English" } }));
    expect(r.isExerciseReview).toBe(true);
    expect(r.isLessonContinue).toBe(false);
  });

  it("keeps free chat out of reviews and lesson steps and gives it all tools", () => {
    const r = classifyRequest(body({ topicId: "PY-1", facet: "loops", codeBuffer: "x", isFreeChat: true }));
    expect(r).toMatchObject({
      isFreeChat: true,
      isExerciseReview: false,
      isLessonContinue: false,
      onlyTools: undefined,
      logTag: "facet: loops",
    });
  });

  it("gives free chat of one screen its own thread, but not when the request is for a facet", () => {
    const chat = classifyRequest(body({ topicId: "PY-1", isFreeChat: true, chatScope: "b1:2" }));
    expect(chat.threadId).toBe("ann:PY-1#chat:b1:2");
    expect(chat.logTag).toBe("chat");
    const facet = classifyRequest(body({ topicId: "PY-1", facet: "loops", chatScope: "b1:2" }));
    expect(facet.threadId).toBe("ann:PY-1#loops");
  });

  it("gives every review its own thread, depending on the code", () => {
    const a = classifyRequest(body({ topicId: "PY-1", facet: "loops", codeBuffer: "print(1)" }));
    const b = classifyRequest(body({ topicId: "PY-1", facet: "loops", codeBuffer: "print(2)" }));
    const again = classifyRequest(body({ topicId: "PY-1", facet: "loops", codeBuffer: "print(1)" }));
    expect(a.threadId).not.toBe(b.threadId);
    expect(a.threadId).toBe(again.threadId);
    expect(a.threadId.startsWith("ann:PY-1#review:loops:")).toBe(true);
  });

  it("passes prefetch and thinking flags through", () => {
    expect(classifyRequest(body({ isPrefetch: true, disableThinking: true }))).toMatchObject({ isPrefetch: true, disableThinking: true });
    expect(classifyRequest(body({}))).toMatchObject({ isPrefetch: false, disableThinking: false });
  });
});
