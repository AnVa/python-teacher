import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LessonBlock } from "@/lib/lesson-blocks";
import { repairBrokenCodeExamples, repairNonEnglishCodeBlocks } from "./code-repair";

const deps = vi.hoisted(() => ({ replies: new Map<string, unknown[]>(), calls: [] as string[] }));
vi.mock("@/lib/ollama/config", () => ({
  createHelperModel: (label: string) => ({
    invoke: async () => {
      deps.calls.push(label);
      const queue = deps.replies.get(label) ?? [];
      const next = queue.length > 0 ? queue.shift() : undefined;
      if (next instanceof Error) throw next;
      return { content: String(next ?? "") };
    },
  }),
}));

const reply = (label: string, ...answers: unknown[]) => deps.replies.set(label, [...(deps.replies.get(label) ?? []), ...answers]);
const theory = (markdown: string): LessonBlock => ({ kind: "theory", markdown });
const ok = (stdout = "", extra = {}) => ({ stdout, stderr: "", exitCode: 0, timedOut: false, ...extra });
const failed = (stderr: string) => ({ stdout: "", stderr, exitCode: 1, timedOut: false });

beforeEach(() => {
  deps.replies.clear();
  deps.calls.length = 0;
});

describe("repairNonEnglishCodeBlocks", () => {
  const russian = "Text\n\n```python\nимя = 1\nprint(имя)\n```\n\nMore";

  it("rewrites code with non-English names, leaving the prose alone", async () => {
    reply("non-English code", "```python\nname = 1\nprint(name)\n```");
    const { blocks, repaired, unrepaired } = await repairNonEnglishCodeBlocks([theory(russian)]);
    expect(repaired).toBe(1);
    expect(unrepaired).toBe(0);
    expect(blocks[0]).toEqual(theory("Text\n\n```python\nname = 1\nprint(name)\n```\n\nMore"));
  });

  it("keeps the original when the rewrite is still not English, empty, or fails", async () => {
    reply("non-English code", "имя = 2", "", new Error("down"));
    for (let i = 0; i < 3; i++) {
      const result = await repairNonEnglishCodeBlocks([theory(russian)]);
      expect(result.blocks[0]).toEqual(theory(russian));
      expect(result.unrepaired).toBe(1);
    }
  });

  it("does not touch English code, strings in other languages, other blocks, or call the model", async () => {
    const blocks: LessonBlock[] = [theory('```python\nprint("привет")  # комментарий\n```'), { kind: "quiz", questions: [] }];
    const result = await repairNonEnglishCodeBlocks(blocks);
    expect(result.blocks).toEqual(blocks);
    expect(deps.calls).toEqual([]);
  });

  it("replaces each of several fences at its own place, even identical ones", async () => {
    const two = "```python\nа = 1\n```\n\nsame again\n\n```python\nа = 1\n```";
    reply("non-English code", "a = 1", "b = 1");
    const { blocks } = await repairNonEnglishCodeBlocks([theory(two)]);
    expect(blocks[0]).toEqual(theory("```python\na = 1\n```\n\nsame again\n\n```python\nb = 1\n```"));
  });
});

describe("repairBrokenCodeExamples", () => {
  const broken = "```python\nfor element in sequence:\n    print(element)\n```";

  it("leaves a working example as it is, and fixes the printed-output comments and the Output section from the real run", async () => {
    const runCode = vi.fn(async () => ok("3\n"));
    const md = "```python\nprint(1 + 2)  # 5\n```\n\nOutput:\n\n```\n5\n```";
    const result = await repairBrokenCodeExamples([theory(md)], runCode);
    expect(result.outputsSynced).toBeGreaterThan(0);
    expect(JSON.stringify(result.blocks)).toContain("# → 3");
    expect(deps.calls).toEqual([]);
  });

  it("returns the block untouched when nothing needs changing", async () => {
    const block = theory("```python\nprint(1)\n```");
    const result = await repairBrokenCodeExamples([block], async () => ok("1\n"));
    expect(result.blocks[0]).toBe(block);
    expect(result).toMatchObject({ repaired: 0, unrepaired: 0, outputsSynced: 0 });
  });

  it("rewrites an example that fails, and accepts the rewrite only after it runs", async () => {
    reply("broken example", "```python\nfor n in [1, 2]:\n    print(n)\n```");
    const runCode = vi.fn(async (code: string) =>
      code.includes("sequence") ? failed("NameError: name 'sequence' is not defined") : ok("1\n2\n")
    );
    const result = await repairBrokenCodeExamples([theory(broken)], runCode);
    expect(result.repaired).toBe(1);
    expect(JSON.stringify(result.blocks)).toContain("for n in [1, 2]");
  });

  it("gives a second attempt after a rewrite that fails too, and then keeps the original", async () => {
    reply("broken example", "bad = (", "still_bad(");
    const runCode = vi.fn(async () => failed("SyntaxError: invalid"));
    const result = await repairBrokenCodeExamples([theory(broken)], runCode);
    expect(deps.calls).toEqual(["broken example", "broken example"]);
    expect(result).toMatchObject({ repaired: 0, unrepaired: 1 });
    expect(result.blocks[0]).toEqual(theory(broken));
  });

  it("accepts a rewrite of a program with a window when only the static check could be done", async () => {
    reply("broken example", "import turtle");
    const runCode = vi.fn(async (code: string) =>
      code.includes("sequence") ? failed("NameError") : { stdout: "", exitCode: 1, timedOut: false, checkedStatically: true }
    );
    expect((await repairBrokenCodeExamples([theory(broken)], runCode)).repaired).toBe(1);
  });

  it("does not repair when repair is off, and counts the example as unrepaired", async () => {
    const result = await repairBrokenCodeExamples([theory(broken)], async () => failed("NameError"), { repair: false });
    expect(result.unrepaired).toBe(1);
    expect(deps.calls).toEqual([]);
  });

  it("leaves an example that timed out (probably waiting for input) or could not be run", async () => {
    const waiting = theory("```python\nx = input()\n```");
    const result = await repairBrokenCodeExamples([waiting, theory("```python\nprint(1)\n```")], async (code) => {
      if (code.includes("input")) return { stdout: "", exitCode: null, timedOut: true };
      throw new Error("could not run");
    });
    expect(result.blocks[0]).toBe(waiting);
    expect(result).toMatchObject({ repaired: 0, unrepaired: 0 });
    expect(deps.calls).toEqual([]);
  });

  it("gives up quietly when the model fails or answers with nothing", async () => {
    reply("broken example", new Error("down"), "");
    const runCode = async () => failed("NameError");
    expect((await repairBrokenCodeExamples([theory(broken)], runCode)).unrepaired).toBe(1);
    expect((await repairBrokenCodeExamples([theory(broken)], runCode)).unrepaired).toBe(1);
  });

  it("passes over blocks that are not theory", async () => {
    const quiz: LessonBlock = { kind: "quiz", questions: [] };
    expect((await repairBrokenCodeExamples([quiz], async () => ok())).blocks[0]).toBe(quiz);
  });
});
