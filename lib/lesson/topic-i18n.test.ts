import { beforeEach, describe, expect, it, vi } from "vitest";

const deps = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@/lib/ollama/config", () => ({ createHelperModel: () => ({ invoke: deps.invoke }) }));

const row = { id: "T-1", topic: "Loops", subtopic: "for, while" };

beforeEach(() => deps.invoke.mockReset());

describe("translateTopicHeader", () => {
  it("returns English as it is without asking the model", async () => {
    const { translateTopicHeader } = await import("./topic-i18n");
    expect(await translateTopicHeader(row, "English")).toEqual({ topic: "Loops", subtopic: "for, while" });
    expect(await translateTopicHeader(row, "")).toEqual({ topic: "Loops", subtopic: "for, while" });
    expect(deps.invoke).not.toHaveBeenCalled();
  });

  it("translates once per topic and language, then answers from memory", async () => {
    const { translateTopicHeader } = await import("./topic-i18n");
    deps.invoke.mockResolvedValue({ content: 'Sure: {"topic": "Циклы", "subtopic": "for, while"}' });
    expect(await translateTopicHeader(row, "Russian")).toEqual({ topic: "Циклы", subtopic: "for, while" });
    expect(await translateTopicHeader(row, "Russian")).toEqual({ topic: "Циклы", subtopic: "for, while" });
    expect(deps.invoke).toHaveBeenCalledTimes(1);
    deps.invoke.mockResolvedValue({ content: '{"topic": "Bucles", "subtopic": "for"}' });
    expect((await translateTopicHeader(row, "Spanish")).topic).toBe("Bucles");
  });

  it("keeps the English part that the model left out or gave as something else", async () => {
    const { translateTopicHeader } = await import("./topic-i18n");
    deps.invoke.mockResolvedValue({ content: '{"topic": "", "subtopic": 5}' });
    expect(await translateTopicHeader({ ...row, id: "T-2" }, "Russian")).toEqual({ topic: "Loops", subtopic: "for, while" });
  });

  it("falls back to English, and does not remember it, when the model fails or answers with no JSON", async () => {
    const { translateTopicHeader } = await import("./topic-i18n");
    deps.invoke.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce({ content: "no json" });
    const other = { ...row, id: "T-3" };
    expect(await translateTopicHeader(other, "Russian")).toEqual({ topic: "Loops", subtopic: "for, while" });
    expect(await translateTopicHeader(other, "Russian")).toEqual({ topic: "Loops", subtopic: "for, while" });
    deps.invoke.mockResolvedValue({ content: '{"topic":"Циклы","subtopic":"x"}' });
    expect((await translateTopicHeader(other, "Russian")).topic).toBe("Циклы");
  });
});
