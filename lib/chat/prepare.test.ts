import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ readProgress: vi.fn() }));
vi.mock("@/lib/excel", () => ({
  readProgress: deps.readProgress,
  userSlugValid: (s: string) => /^[a-z0-9-]+$/.test(s),
  topicAspects: (subtopic: string) => subtopic.split(",").map((s) => s.trim()),
  hasAspect: (list: string[], a: string) => list.includes(a),
}));

import { prepareChatBody } from "./prepare";
import type { ChatRequestBody } from "./types";

beforeEach(() => {
  deps.readProgress
    .mockReset()
    .mockResolvedValue([{ id: "T1", subtopic: "for, while", facetPlan: [], confirmedAspects: ["for"], difficulties: "a; b" }]);
});

describe("prepareChatBody", () => {
  it("leaves an ordinary message as it is", async () => {
    const body: ChatRequestBody = { user: "ann", message: "hello" };
    expect(await prepareChatBody(body)).toEqual({ reviewData: undefined, reviewMissingKeywords: [] });
    expect(body.message).toBe("hello");
  });

  it("copes with a body that is not there", async () => {
    expect(await prepareChatBody(null)).toEqual({ reviewData: undefined, reviewMissingKeywords: [] });
  });

  it("writes the review prompt, and returns the data it was written from, with the constructs the code lacks", async () => {
    const body: ChatRequestBody = {
      user: "ann",
      message: "ignored",
      context: { codeBuffer: "x = 1", exerciseReview: { task: "Use a `for` loop to sum", inputs: [], language: "English" } },
    };
    const prepared = await prepareChatBody(body);
    expect(prepared.reviewMissingKeywords).toContain("for");
    expect(prepared.reviewData).toMatchObject({ task: "Use a `for` loop to sum", missingKeywords: prepared.reviewMissingKeywords });
    expect(body.message).toContain("Use a `for` loop to sum");
  });

  it("writes a lesson request, and for 'continue' names the parts not confirmed yet and the latest troubles", async () => {
    const body: ChatRequestBody = {
      user: "ann",
      message: "ignored",
      context: { topicId: "T1", lessonRequest: { kind: "continue", plan: ["for", "while"] } },
    };
    await prepareChatBody(body);
    expect(body.context?.lessonRequest).toMatchObject({ unconfirmed: ["while"], troubles: ["a", "b"] });
    expect(body.message).not.toBe("ignored");
  });

  it("does not look up the topic for a 'continue' without a valid user or topic, or when the topic is unknown", async () => {
    const noTopic: ChatRequestBody = { user: "ann", message: "m", context: { lessonRequest: { kind: "continue", plan: [] } } };
    const badUser: ChatRequestBody = {
      user: "../x",
      message: "m",
      context: { topicId: "T1", lessonRequest: { kind: "continue", plan: [] } },
    };
    const unknown: ChatRequestBody = {
      user: "ann",
      message: "m",
      context: { topicId: "NOPE", lessonRequest: { kind: "continue", plan: [] } },
    };
    for (const body of [noTopic, badUser, unknown]) await prepareChatBody(body);
    expect(deps.readProgress).toHaveBeenCalledTimes(1);
    expect(unknown.context?.lessonRequest).not.toHaveProperty("unconfirmed");
  });
});
