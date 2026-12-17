import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LessonBlock } from "@/lib/lesson-blocks";
import { alignExamplesWithText } from "./example-consistency";

const deps = vi.hoisted(() => ({ answers: [] as unknown[], prompts: [] as string[], logEvent: vi.fn() }));
vi.mock("@/lib/logging/activity-log", () => ({ logEvent: deps.logEvent }));
vi.mock("@/lib/ollama/config", () => ({
  createHelperModel: () => ({
    invoke: async (messages: { content: string }[]) => {
      deps.prompts.push(messages[0].content);
      const next = deps.answers.shift();
      if (next instanceof Error) throw next;
      return { content: String(next ?? "") };
    },
  }),
}));

const prose = "This section explains how keyword arguments work in a function call. ".repeat(3);
const original =
  "def greet(name, greeting):\n    print(greeting, name)\ngreet(name='Ann', greeting='Hi')\ngreet(greeting='Yo', name='Bob')";
const section = (code = original, text = prose): LessonBlock => ({ kind: "theory", markdown: `${text}\n\n\`\`\`python\n${code}\n\`\`\`` });
const replacement = "def show(name, greeting):\n    print(greeting, name)\nshow(name='Cy', greeting='Hey')\nshow(greeting='Hi', name='Di')";
const runOk = vi.fn(async () => ({ stdout: "", exitCode: 0, timedOut: false }));

// The helper is asked, in order: the concept of the text, what the code demonstrates, whether they match, then (if not) for a replacement.
const mismatch = (...rest: unknown[]) => deps.answers.push("keyword arguments", "default values", "No", ...rest);

beforeEach(() => {
  deps.answers.length = 0;
  deps.prompts.length = 0;
  deps.logEvent.mockReset();
  runOk.mockClear();
});

describe("alignExamplesWithText", () => {
  it("keeps a section whose example matches its text", async () => {
    deps.answers.push("keyword arguments", "keyword arguments", "Yes");
    const block = section();
    const result = await alignExamplesWithText([block], "English", runOk);
    expect(result).toEqual({ blocks: [block], fixed: 0 });
  });

  it("replaces an example about another concept with one that runs", async () => {
    mismatch(`\`\`\`python\n${replacement}\n\`\`\``);
    const result = await alignExamplesWithText([section()], "English", runOk);
    expect(result.fixed).toBe(1);
    expect(JSON.stringify(result.blocks)).toContain("show(name=");
    expect(deps.logEvent).toHaveBeenCalledWith(expect.stringContaining("consistency: replaced"), "success");
  });

  it("keeps the original when the replacement does not run, times out, or cannot be run", async () => {
    for (const run of [
      async () => ({ stdout: "", exitCode: 1, timedOut: false }),
      async () => ({ stdout: "", exitCode: 0, timedOut: true }),
      async () => {
        throw new Error("no runner");
      },
    ]) {
      mismatch(replacement);
      const block = section();
      expect((await alignExamplesWithText([block], "English", run)).blocks[0]).toBe(block);
    }
  });

  it("keeps the original when the replacement is much smaller, or drops a name the text talks about", async () => {
    const text = `${prose} The parameter \`greeting\` is passed by name.`;
    mismatch("print('x')");
    const small = section(original, text);
    expect((await alignExamplesWithText([small], "English", runOk)).fixed).toBe(0);
    mismatch("def f(a, b):\n    print(a, b)\nf(a=1, b=2)\nf(b=1, a=2)");
    expect((await alignExamplesWithText([small], "English", runOk)).fixed).toBe(0);
    expect(runOk).not.toHaveBeenCalled();
  });

  it("asks again when the replacement is the same code, and then uses a different one", async () => {
    mismatch(original, replacement);
    expect((await alignExamplesWithText([section()], "English", runOk)).fixed).toBe(1);
    expect(deps.prompts.at(-1)).toContain("identical");
  });

  it("when the text is about a function the example never calls, does not ask the helper whether they match", async () => {
    const zipText = `${prose} The function \`zip()\` pairs items; calling \`zip()\` returns an iterator.`;
    deps.answers.push("zip", `\`\`\`python\n${original}\nprint(list(zip([1], [2])))\n\`\`\``);
    const result = await alignExamplesWithText([section(original, zipText)], "English", runOk);
    expect(result.fixed).toBe(1);
    expect(deps.prompts).toHaveLength(2);
  });

  it("insists that a replacement calls the function the text is about", async () => {
    const zipText = `${prose} The function \`zip()\` pairs items; calling \`zip()\` returns an iterator.`;
    deps.answers.push("zip", `${original}\nprint(1)`, `${original}\nprint(list(zip([1], [2])))`);
    expect((await alignExamplesWithText([section(original, zipText)], "English", runOk)).fixed).toBe(1);
    expect(deps.prompts.at(-1)).toContain("zip()");
  });

  it("gives up without changes when the helper fails or returns nothing", async () => {
    deps.answers.push(new Error("down"));
    const block = section();
    expect((await alignExamplesWithText([block], "English", runOk)).blocks[0]).toBe(block);
    mismatch("", "");
    expect((await alignExamplesWithText([block], "English", runOk)).fixed).toBe(0);
  });

  it("skips blocks that are not theory, have no or several examples, or have too little text", async () => {
    const blocks: LessonBlock[] = [
      { kind: "quiz", questions: [] },
      { kind: "theory", markdown: "Only text." },
      { kind: "theory", markdown: `${prose}\n\n\`\`\`python\na = 1\n\`\`\`\n\n\`\`\`python\nb = 2\n\`\`\`` },
      section(original, "Short."),
    ];
    const result = await alignExamplesWithText(blocks, "English", runOk);
    expect(result.blocks).toEqual(blocks);
    expect(deps.prompts).toEqual([]);
  });
});
