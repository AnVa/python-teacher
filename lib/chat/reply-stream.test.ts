import { describe, expect, it, vi } from "vitest";
import { collectReply, newReply } from "./reply-stream";

vi.mock("@/lib/logging/activity-log", () => ({ logEvent: vi.fn() }));

type Message = {
  content?: unknown;
  getType: () => string;
  tool_calls?: unknown[];
  name?: string;
  additional_kwargs?: { reasoning_content?: unknown };
};
const ai = (content: string, extra: Partial<Message> = {}): [Message, unknown] => [{ content, getType: () => "ai", ...extra }, {}];
const tool = (content: string, name = "run_python"): [Message, unknown] => [{ content, getType: () => "tool", name }, {}];

async function* stream(...chunks: [Message, unknown][]) {
  for (const chunk of chunks) yield chunk;
}

function run(chunks: [Message, unknown][]) {
  const reply = newReply();
  const emitted: string[] = [];
  let stopped = false;
  return collectReply(stream(...chunks), reply, { logTag: "t", emit: (t) => emitted.push(t), stopGeneration: () => (stopped = true) }).then(
    () => ({
      reply,
      emitted,
      stopped,
    })
  );
}

describe("newReply", () => {
  it("starts empty", () => {
    expect(newReply()).toEqual({ fullText: "", fullReasoningText: "", toolCallCount: 0, repetitionDetected: false });
  });
});

describe("collectReply", () => {
  it("accumulates the text of the model's chunks and emits each one", async () => {
    const { reply, emitted } = await run([ai("Hello "), ai("world")]);
    expect(reply.fullText).toBe("Hello world");
    expect(emitted).toEqual(["Hello ", "world"]);
  });

  it("ignores empty chunks and chunks that are not from the model", async () => {
    const { reply } = await run([ai(""), tool("tool output"), ai("Answer")]);
    expect(reply.fullText).toBe("Answer");
  });

  it("separates the text after a tool result from the text before it", async () => {
    const { reply } = await run([ai("Before"), tool("42"), ai("After")]);
    expect(reply.fullText).toBe("Before\n\nAfter");
  });

  it("keeps the reasoning apart from the answer", async () => {
    const { reply } = await run([ai("", { additional_kwargs: { reasoning_content: "thinking about it" } }), ai("Answer")]);
    expect(reply.fullReasoningText).toBe("thinking about it");
    expect(reply.fullText).toBe("Answer");
  });

  it("turns a quiz tool call into a quiz block in the reply and counts the call", async () => {
    const call = { name: "quiz", args: { question: "q", options: ["a", "b"], correctIndex: 0 } };
    const { reply, emitted } = await run([ai("", { tool_calls: [call] })]);
    expect(reply.toolCallCount).toBe(1);
    expect(reply.fullText).toContain("```quiz\n");
    expect(reply.fullText).toContain('"question":"q"');
    expect(emitted.join("")).toBe(reply.fullText);
  });

  it("counts other tool calls without adding text", async () => {
    const { reply } = await run([ai("", { tool_calls: [{ name: "run_python", args: { code: "1" } }] })]);
    expect(reply).toMatchObject({ toolCallCount: 1, fullText: "" });
  });

  it("stops the generation when the text starts to loop and keeps only what came before the loop", async () => {
    const sentence = "The loop variable holds the current element of the collection on every single pass through the loop body now. ";
    const chunks = Array.from({ length: 6 }, () => ai(sentence));
    const { reply, stopped } = await run([ai("Intro. "), ...chunks]);
    expect(stopped).toBe(true);
    expect(reply.repetitionDetected).toBe(true);
    expect(reply.fullText.startsWith("Intro. ")).toBe(true);
    expect(reply.fullText.length).toBeLessThan(("Intro. " + sentence.repeat(6)).length);
  });

  it("does not judge repetition inside a code fence", async () => {
    const line = "print('the same line again and again and again and again and again')\n";
    const { reply, stopped } = await run([ai("```python\n"), ...Array.from({ length: 12 }, () => ai(line))]);
    expect(stopped).toBe(false);
    expect(reply.repetitionDetected).toBe(false);
  });
});
