import { beforeEach, describe, expect, it, vi } from "vitest";
import { assessTopic } from "./topic-assessment";

const deps = vi.hoisted(() => ({ readProgress: vi.fn(), invoke: vi.fn(), prompts: [] as string[], logEvent: vi.fn() }));
vi.mock("@/lib/logging/activity-log", () => ({ logEvent: deps.logEvent }));
vi.mock("@/lib/excel/progress/part-scores", () => ({
  formatPartScores: (scores: Record<string, { quiz?: number; exercise?: number }>) =>
    Object.entries(scores)
      .map(([k, v]) => `${k}: quiz ${v.quiz ?? "-"}`)
      .join("; "),
}));
vi.mock("@/lib/excel", async () => ({
  ...(await vi.importActual<typeof import("@/lib/excel/progress/aspects")>("@/lib/excel/progress/aspects")),
  readProgress: deps.readProgress,
}));
vi.mock("@/lib/ollama/config", () => ({
  createHelperModel: () => ({
    invoke: async (messages: { content: string }[]) => {
      deps.prompts.push(messages[0].content);
      return deps.invoke();
    },
  }),
}));

const topic = (extra = {}) => ({
  id: "T1",
  topic: "Loops",
  subtopic: "for, while",
  facetPlan: [],
  status: "in_progress",
  attempts: 1,
  difficulties: "",
  confirmedAspects: ["for", "while"],
  partScores: {},
  ...extra,
});
const verdict = (...parts: { part: string; learned: boolean; reason?: string }[]) =>
  deps.invoke.mockResolvedValue({ content: JSON.stringify({ parts }) });

beforeEach(() => {
  deps.readProgress.mockReset().mockResolvedValue([topic()]);
  deps.invoke.mockReset();
  deps.prompts.length = 0;
  deps.logEvent.mockReset();
});

describe("assessTopic: when the teacher is not asked", () => {
  it("does not ask for an unknown or completed topic, an unreadable file, or a topic without parts", async () => {
    deps.readProgress.mockResolvedValue([topic({ status: "completed" })]);
    expect(await assessTopic("ann", "T1")).toEqual([]);
    expect(await assessTopic("ann", "NOPE")).toEqual([]);
    deps.readProgress.mockRejectedValue(new Error("no file"));
    expect(await assessTopic("ann", "T1")).toEqual([]);
    deps.readProgress.mockResolvedValue([topic({ subtopic: "", facetPlan: [] })]);
    expect(await assessTopic("ann", "T1")).toEqual([]);
    expect(deps.prompts).toEqual([]);
  });

  it("does not ask once the student has practised a lot", async () => {
    deps.readProgress.mockResolvedValue([topic({ attempts: 50, difficulties: "[for] slip" })]);
    expect(await assessTopic("ann", "T1")).toEqual([]);
    expect(deps.prompts).toEqual([]);
  });

  it("does not ask when every part is passed without trouble", async () => {
    expect(await assessTopic("ann", "T1")).toEqual([]);
    expect(deps.prompts).toEqual([]);
  });
});

describe("assessTopic: the teacher's judgement", () => {
  const troubled = () =>
    deps.readProgress.mockResolvedValue([
      topic({ difficulties: "[for] missed the range end; [while] forgot the increment; Revisit [for] note" }),
    ]);

  it("sends the facts of the troubled parts only, with the notes of each", async () => {
    deps.readProgress.mockResolvedValue([
      topic({ difficulties: "[for] missed the range end; Revisit [for] ignored", partScores: { for: { quiz: 4 } } }),
    ]);
    verdict({ part: "for", learned: true });
    await assessTopic("ann", "T1");
    expect(deps.prompts[0]).toContain('"Loops"');
    expect(deps.prompts[0]).toContain("- for (passed, but with slips, scores of 1-10: quiz 4): missed the range end");
    expect(deps.prompts[0]).not.toContain("- while");
    expect(deps.prompts[0]).not.toContain("ignored");
  });

  it("sends back the parts judged not learned, with the teacher's reason", async () => {
    troubled();
    verdict({ part: "FOR", learned: false, reason: "explain range() again" }, { part: "while", learned: true, reason: "ok" });
    expect(await assessTopic("ann", "T1")).toEqual([{ part: "for", reason: "explain range() again" }]);
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("back to: for (explain range() again)"), "info");
  });

  it("uses a general reason when the teacher gave none", async () => {
    troubled();
    verdict({ part: "while", learned: false, reason: "  " });
    expect(await assessTopic("ann", "T1")).toEqual([{ part: "while", reason: "go over it again" }]);
  });

  it("returns nothing when the teacher finds everything learned, and says so in the log", async () => {
    troubled();
    verdict({ part: "for", learned: true }, { part: "while", learned: true });
    expect(await assessTopic("ann", "T1")).toEqual([]);
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("all learned"), "info");
  });

  it("never lets the teacher pass a part the student did not pass", async () => {
    deps.readProgress.mockResolvedValue([topic({ confirmedAspects: ["for"] })]);
    verdict({ part: "while", learned: true });
    expect(await assessTopic("ann", "T1")).toEqual([{ part: "while", reason: "go over it again" }]);
  });

  it("uses the plan of the topic for its parts when there is one", async () => {
    deps.readProgress.mockResolvedValue([topic({ facetPlan: ["basics"], confirmedAspects: [] })]);
    verdict();
    expect(await assessTopic("ann", "T1")).toEqual([{ part: "basics", reason: "go over it again" }]);
  });

  it("sends nothing back when the answer is not usable or the call fails, leaving the rules to decide", async () => {
    troubled();
    deps.invoke.mockResolvedValueOnce({ content: "not json" });
    expect(await assessTopic("ann", "T1")).toEqual([]);
    deps.invoke.mockRejectedValueOnce(new Error("down"));
    expect(await assessTopic("ann", "T1")).toEqual([]);
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("could not be assessed"), "error");
    deps.invoke.mockResolvedValueOnce({ content: JSON.stringify({ parts: "x" }) });
    expect(await assessTopic("ann", "T1")).toEqual([]);
  });
});
