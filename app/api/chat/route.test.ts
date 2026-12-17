import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PREFETCH_ABORTED_MARKER } from "@/lib/chat/markers";
import type { CollectedReply } from "@/lib/chat/reply-stream";

const deps = vi.hoisted(() => ({
  logEvent: vi.fn(),
  finishReply: vi.fn(),
  saveReplyToLessonState: vi.fn(),
  trackCoverage: vi.fn(),
  collectReply: vi.fn(),
  recordReviewOutcome: vi.fn(),
  buildUserContent: vi.fn(),
  readProgress: vi.fn(),
  createTutorAgent: vi.fn(),
  capThread: vi.fn(),
  rememberThread: vi.fn(),
  resetThread: vi.fn(),
  missingRequiredKeywords: vi.fn(),
  streamStructuredReview: vi.fn(),
  judgeSolution: vi.fn(),
  beginChatTurn: vi.fn(),
  endChatTurn: vi.fn(),
  isChatActive: vi.fn(),
  registerChatPrefetch: vi.fn(),
  waitForChatIdle: vi.fn(),
  stream: vi.fn(),
}));
vi.mock("@/lib/logging/activity-log", () => ({ logEvent: deps.logEvent }));
vi.mock("@/lib/chat/finish-reply", () => ({ finishReply: deps.finishReply }));
vi.mock("@/lib/chat/persist", () => ({ saveReplyToLessonState: deps.saveReplyToLessonState, trackCoverage: deps.trackCoverage }));
vi.mock("@/lib/chat/reply-stream", async (original) => ({
  ...(await original<typeof import("@/lib/chat/reply-stream")>()),
  collectReply: deps.collectReply,
}));
vi.mock("@/lib/chat/review-outcome", () => ({ recordReviewOutcome: deps.recordReviewOutcome }));
vi.mock("@/lib/chat/user-content", () => ({ buildUserContent: deps.buildUserContent }));
vi.mock("@/lib/excel", () => ({
  readProgress: deps.readProgress,
  userSlugValid: (s: string) => /^[a-z0-9-]+$/.test(s),
  topicAspects: (subtopic: string) => subtopic.split(",").map((s) => s.trim()),
  hasAspect: (list: string[], a: string) => list.includes(a),
}));
vi.mock("@/lib/langchain/agent", () => ({
  AGENT_RECURSION_LIMIT: 50,
  OLLAMA_MODEL: "test-model",
  createTutorAgent: deps.createTutorAgent,
  capThread: deps.capThread,
  rememberThread: deps.rememberThread,
  resetThread: deps.resetThread,
}));
vi.mock("@/lib/langchain/exercise-facts", () => ({ missingRequiredKeywords: deps.missingRequiredKeywords }));
vi.mock("@/lib/langchain/review-stream", () => ({ streamStructuredReview: deps.streamStructuredReview }));
vi.mock("@/lib/langchain/review-verdict", () => ({ judgeSolution: deps.judgeSolution }));
vi.mock("@/lib/ollama/priority", () => ({
  beginChatTurn: deps.beginChatTurn,
  endChatTurn: deps.endChatTurn,
  isChatActive: deps.isChatActive,
  registerChatPrefetch: deps.registerChatPrefetch,
  waitForChatIdle: deps.waitForChatIdle,
}));

import { POST } from "./route";

const request = (body: unknown) =>
  new NextRequest("http://localhost:3000/api/chat", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
const lesson = { user: "ann", message: "m", context: { topicId: "T1", facet: "for", isLessonStep: true } };
const review = {
  user: "ann",
  message: "ignored",
  context: {
    topicId: "T1",
    facet: "for",
    isLessonStep: true,
    codeBuffer: "x = 1",
    lastRunResult: { stdout: "", stderr: "", exitCode: 0 },
    exerciseReview: { task: "Do it", inputs: [], language: "English" },
  },
};

// What collectReply puts into the reply the route hands it.
let replyText = "Reply text";
const text = async (response: Response) => await response.text();
const completed = (id: string, status = "in_progress") => ({
  id,
  status,
  subtopic: "for, while",
  facetPlan: [],
  confirmedAspects: ["for"],
  difficulties: "a; b",
});

beforeEach(() => {
  for (const mock of Object.values(deps)) mock.mockReset();
  replyText = "Reply text";
  deps.readProgress.mockResolvedValue([completed("T1")]);
  deps.createTutorAgent.mockResolvedValue({ stream: deps.stream });
  deps.stream.mockResolvedValue({});
  deps.buildUserContent.mockImplementation(async (b: { message: string }) => `content:${b.message}`);
  deps.missingRequiredKeywords.mockReturnValue([]);
  deps.collectReply.mockImplementation(async (_s, reply: CollectedReply, o: { emit: (t: string) => void }) => {
    reply.fullText = replyText;
    o.emit(replyText);
  });
  deps.finishReply.mockImplementation(async (reply: CollectedReply) => reply.fullText);
  deps.isChatActive.mockReturnValue(false);
  deps.waitForChatIdle.mockResolvedValue(undefined);
  deps.registerChatPrefetch.mockReturnValue(() => {});
  deps.judgeSolution.mockResolvedValue({ passed: true, unmet: [] });
  deps.streamStructuredReview.mockResolvedValue("Structured review");
});

describe("POST /api/chat: the request", () => {
  it("refuses a body that is not JSON, has no valid user, or has no message", async () => {
    for (const body of ["nope", {}, { user: "ann" }, { user: "../x", message: "m" }, { message: "m" }]) {
      const response = await POST(request(body));
      expect(response.status).toBe(400);
    }
    expect(deps.createTutorAgent).not.toHaveBeenCalled();
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("400"), "error");
  });

  it("builds the text of a lesson request on the server, and tells the model which parts are not confirmed yet", async () => {
    const body = {
      user: "ann",
      message: "ignored",
      context: { topicId: "T1", isLessonStep: true, lessonRequest: { kind: "continue", plan: ["for", "while"] } },
    };
    await text(await POST(request(body)));
    const sent = deps.buildUserContent.mock.calls[0][0];
    expect(sent.message).not.toBe("ignored");
    expect(sent.context.lessonRequest).toMatchObject({ unconfirmed: ["while"], troubles: ["a", "b"] });
  });
});

describe("POST /api/chat: an ordinary reply", () => {
  it("streams the reply, takes priority over background work and gives it back", async () => {
    const response = await POST(request(lesson));
    expect(response.headers.get("Content-Type")).toContain("text/plain");
    expect(await text(response)).toBe("Reply text");
    expect(deps.beginChatTurn).toHaveBeenCalledTimes(1);
    expect(deps.endChatTurn).toHaveBeenCalledTimes(1);
    expect(deps.resetThread).toHaveBeenCalledWith("ann:T1#for");
    expect(deps.rememberThread).toHaveBeenCalledWith("ann:T1#for");
    expect(deps.recordReviewOutcome).toHaveBeenCalled();
    expect(deps.trackCoverage).toHaveBeenCalledWith(expect.objectContaining({ topicId: "T1" }), "Reply text");
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("← 200"), "success");
  });

  it("caps the history of a 'continue' step instead of resetting it", async () => {
    await text(await POST(request({ user: "ann", message: "m", context: { topicId: "T1", isLessonStep: true } })));
    expect(deps.capThread).toHaveBeenCalledWith("ann:T1", 8);
    expect(deps.resetThread).not.toHaveBeenCalled();
  });

  it("gives the model the settings of the request", async () => {
    await text(await POST(request({ user: "ann", message: "hi", context: { isFreeChat: true, disableThinking: true } })));
    expect(deps.createTutorAgent).toHaveBeenCalledWith("ann", { freeChatMode: true, think: false, onlyTools: undefined });
  });

  it("does not record coverage for a free chat or a topic that is only being revised", async () => {
    await text(await POST(request({ user: "ann", message: "hi", context: { topicId: "T1", isFreeChat: true } })));
    expect(deps.trackCoverage).not.toHaveBeenCalled();
    deps.recordReviewOutcome.mockClear();
    deps.readProgress.mockResolvedValue([completed("T1", "completed")]);
    await text(await POST(request(lesson)));
    expect(deps.trackCoverage).not.toHaveBeenCalled();
    expect(deps.recordReviewOutcome).not.toHaveBeenCalled();
  });

  it("logs an empty reply, and one that was discarded as cut off, as errors", async () => {
    replyText = "";
    await text(await POST(request(lesson)));
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("EMPTY reply"), "error");
    replyText = "partial";
    deps.finishReply.mockResolvedValue("");
    await text(await POST(request({ ...lesson, message: "other" })));
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("discarded"), "error");
  });
});

describe("POST /api/chat: identical requests at the same time", () => {
  it("the second waits for the first instead of starting another generation", async () => {
    let release: () => void = () => {};
    deps.collectReply.mockImplementationOnce(async (_s, reply: CollectedReply, o: { emit: (t: string) => void }) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      reply.fullText = "Shared";
      o.emit("Shared");
    });
    const first = await POST(request(lesson));
    const firstText = text(first);
    await vi.waitFor(() => expect(release).not.toBeUndefined());
    const second = await POST(request(lesson));
    release();
    expect(await firstText).toBe("Shared");
    expect(await text(second)).toContain("Shared");
    expect(deps.collectReply).toHaveBeenCalledTimes(1);
    expect(deps.beginChatTurn).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/chat: errors", () => {
  it("shows the error, with what to check, when nothing was written", async () => {
    deps.collectReply.mockRejectedValue(new Error("model down"));
    const out = await text(await POST(request(lesson)));
    expect(out).toContain("[Agent error: model down.");
    expect(out).toContain("ollama pull test-model");
    expect(deps.endChatTurn).toHaveBeenCalledTimes(1);
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("← 500 model down"), "error");
  });

  it("keeps what was written, saves it and does not show the error", async () => {
    deps.collectReply.mockImplementation(async (_s, reply: CollectedReply) => {
      reply.fullText = "Good part";
      throw new Error("malformed tool call");
    });
    const out = await text(await POST(request(lesson)));
    expect(out).not.toContain("Agent error");
    expect(deps.saveReplyToLessonState).toHaveBeenCalledWith(expect.anything(), "Good part");
    expect(deps.trackCoverage).toHaveBeenCalledWith(expect.anything(), "Good part");
  });

  it("does not save or track a partial reply of a free chat or a revised topic", async () => {
    deps.collectReply.mockImplementation(async (_s, reply: CollectedReply) => {
      reply.fullText = "part";
      throw new Error("x");
    });
    await text(await POST(request({ user: "ann", message: "hi", context: { topicId: "T1", isFreeChat: true } })));
    expect(deps.trackCoverage).not.toHaveBeenCalled();
    deps.readProgress.mockResolvedValue([completed("T1", "completed")]);
    await text(await POST(request(lesson)));
    expect(deps.saveReplyToLessonState).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/chat: background requests", () => {
  const background = { ...lesson, context: { ...lesson.context, isPrefetch: true } };

  it("wait for the active chat turn, do not take priority themselves and do not keep it", async () => {
    deps.isChatActive.mockReturnValue(true);
    const unregister = vi.fn();
    deps.registerChatPrefetch.mockReturnValue(unregister);
    expect(await text(await POST(request(background)))).toBe("Reply text");
    expect(deps.waitForChatIdle).toHaveBeenCalled();
    expect(deps.beginChatTurn).not.toHaveBeenCalled();
    expect(deps.endChatTurn).not.toHaveBeenCalled();
    expect(unregister).toHaveBeenCalled();
  });

  it("end with the marker, and without a saved reply, when a chat turn interrupts them", async () => {
    deps.registerChatPrefetch.mockImplementation((controller: AbortController) => {
      deps.collectReply.mockImplementation(async (_s, reply: CollectedReply, o: { emit: (t: string) => void }) => {
        reply.fullText = "half";
        o.emit("half");
        controller.abort();
      });
      return () => {};
    });
    const out = await text(await POST(request(background)));
    expect(out).toBe(`half${PREFETCH_ABORTED_MARKER}`);
    expect(deps.finishReply).not.toHaveBeenCalled();
    expect(deps.saveReplyToLessonState).not.toHaveBeenCalled();
  });

  it("also end with the marker when the interruption surfaces as an error", async () => {
    deps.registerChatPrefetch.mockImplementation((controller: AbortController) => {
      deps.collectReply.mockImplementation(async () => {
        controller.abort();
        throw new Error("aborted");
      });
      return () => {};
    });
    expect(await text(await POST(request(background)))).toBe(PREFETCH_ABORTED_MARKER);
  });
});

describe("POST /api/chat: the review of an exercise", () => {
  it("judges the solution first, then streams the structured review and records the verdict", async () => {
    const verdict = { passed: true, unmet: [] };
    deps.judgeSolution.mockResolvedValue(verdict);
    const out = await text(await POST(request(review)));
    expect(deps.judgeSolution).toHaveBeenCalledWith(expect.objectContaining({ task: "Do it", code: "x = 1" }));
    expect(deps.streamStructuredReview).toHaveBeenCalled();
    expect(deps.collectReply).not.toHaveBeenCalled();
    expect(deps.finishReply.mock.calls[0][0].fullText).toBe("Structured review");
    expect(deps.recordReviewOutcome).toHaveBeenCalledWith(expect.anything(), verdict);
    expect(out).toBe("");
  });

  it("tells the model which requirements are not met", async () => {
    deps.judgeSolution.mockResolvedValue({ passed: false, unmet: ["uses a loop"] });
    await text(await POST(request(review)));
    expect(deps.buildUserContent.mock.calls.some(([b]) => String(b.message).includes("uses a loop"))).toBe(true);
    const [messages] = deps.streamStructuredReview.mock.calls[0];
    expect(messages[1].content).toContain("uses a loop");
  });

  it("does not judge without a code or a run result", async () => {
    const noRun = { ...review, context: { ...review.context, lastRunResult: undefined } };
    await text(await POST(request(noRun)));
    expect(deps.judgeSolution).not.toHaveBeenCalled();
    expect(deps.recordReviewOutcome).toHaveBeenCalledWith(expect.anything(), null);
  });

  it("falls back to a review written as text when the structured one fails or is empty", async () => {
    deps.streamStructuredReview.mockRejectedValueOnce(new Error("bad json"));
    await text(await POST(request(review)));
    expect(deps.collectReply).toHaveBeenCalledTimes(1);
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("structured review failed — bad json"), "error");
    deps.streamStructuredReview.mockResolvedValueOnce(null);
    await text(await POST(request({ ...review, message: "again", context: { ...review.context, codeBuffer: "x = 2" } })));
    expect(deps.collectReply).toHaveBeenCalledTimes(2);
  });
});

describe("POST /api/chat: the client leaves", () => {
  it("the generation runs to the end and the reply of a lesson step is saved", async () => {
    let release: () => void = () => {};
    deps.collectReply.mockImplementation(async (_s, reply: CollectedReply, o: { emit: (t: string) => void }) => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      reply.fullText = "Finished anyway";
      o.emit("Finished anyway");
    });
    const response = await POST(request(lesson));
    await response.body?.cancel();
    await vi.waitFor(() => expect(deps.collectReply).toHaveBeenCalled());
    release();
    await vi.waitFor(() => expect(deps.saveReplyToLessonState).toHaveBeenCalledWith(expect.anything(), "Finished anyway"));
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("client disconnected, but generation ran to completion"), "success");
    await vi.waitFor(() => expect(deps.endChatTurn).toHaveBeenCalled());
  });

  it("a background request whose client left before it started does not start", async () => {
    let release: () => void = () => {};
    deps.waitForChatIdle.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        })
    );
    const response = await POST(request({ ...lesson, context: { ...lesson.context, isPrefetch: true } }));
    await response.body?.cancel();
    release();
    await vi.waitFor(() => expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("client disconnected")));
    expect(deps.collectReply).not.toHaveBeenCalled();
  });
});
