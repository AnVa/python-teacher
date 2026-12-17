import { describe, expect, it } from "vitest";
import { PREFETCH_ABORTED_MARKER, TRUNCATED_REPLY_MARKER } from "@/lib/chat/markers";
import {
  codeDunderNames,
  dedentFences,
  dropCommentOnlyCode,
  dropEchoedStudentCode,
  dropEmptyOutputSections,
  dropExerciseBlocks,
  dropLeakedToolCalls,
  dropLessonBlocks,
  dropOrphanOutput,
  dropReasoningPreamble,
  dropStrayFences,
  dropUnrelatedExamples,
  finishReviewText,
  hideOpenFence,
  outsideCodeLines,
  prepareReviewText,
  repairGluedMarkdown,
  replaceInlineLatex,
} from "./markdown";

const fence = (code: string, lang = "python") => `\`\`\`${lang}\n${code}\n\`\`\``;

describe("outsideCodeLines", () => {
  it("blanks code lines and the fences but keeps the line count", () => {
    const text = `intro\n${fence("# not a heading\nx = 1")}\noutro`;
    const lines = outsideCodeLines(text);
    expect(lines).toHaveLength(text.split("\n").length);
    expect(lines.filter(Boolean)).toEqual(["intro", "outro"]);
  });
});

describe("dropStrayFences", () => {
  it("leaves well-formed markdown alone", () => {
    const text = `Text\n\n${fence("a = 1")}\n\nMore`;
    expect(dropStrayFences(text)).toBe(text);
  });

  it("removes a bare closing fence that closes nothing", () => {
    const text = `${fence("a = 1")}\n\`\`\`\n\nText after`;
    const fixed = dropStrayFences(text);
    expect(fixed.match(/```/g)).toHaveLength(2);
    expect(fixed).toContain("Text after");
  });

  it("does not touch a block that really is left open at the end", () => {
    const text = "Text\n\n```python\nx = 1\n";
    expect(dropStrayFences(text)).toBe(text);
  });

  it("closes a quiz or exercise block whose JSON is complete but was not closed before the next block", () => {
    const quiz = '```quiz\n{"question": "q", "options": ["a", "b"], "correctIndex": 0}';
    const exercise = '```exercise\n{"instructions": "do it", "starterCode": ""}\n```';
    const fixed = dropStrayFences(`${quiz}\n${exercise}`);
    expect(fixed.match(/^```/gm)).toHaveLength(4);
    expect(fixed.indexOf("```exercise")).toBeGreaterThan(fixed.indexOf('"correctIndex": 0}'));
  });

  it("does not invent a closing fence for a JSON block that is cut off in the middle", () => {
    const cut = '```quiz\n{"question": "q", "opti\n```exercise\n{"instr';
    expect(dropStrayFences(cut).match(/^```/gm)).toHaveLength(2);
  });
});

describe("dropReasoningPreamble", () => {
  it("removes planning paragraphs before the first code block", () => {
    const text = `I must explain the facet now.\n\nA loop repeats actions.\n\n${fence("for i in range(2): pass")}`;
    const cleaned = dropReasoningPreamble(text);
    expect(cleaned).not.toContain("I must explain");
    expect(cleaned).toContain("A loop repeats actions.");
    expect(cleaned).toContain("for i in range(2)");
  });

  it("leaves a normal lesson unchanged", () => {
    const text = `A loop repeats actions.\n\n${fence("x = 1")}`;
    expect(dropReasoningPreamble(text)).toBe(text);
  });
});

describe("dropLessonBlocks and dropExerciseBlocks", () => {
  it("cuts quiz and exercise fences out of a review, and the stream markers", () => {
    const text = `Good job.\n\n\`\`\`quiz\n{"q": 1}\n\`\`\`\n\nBye${TRUNCATED_REPLY_MARKER}${PREFETCH_ABORTED_MARKER}`;
    const cleaned = dropLessonBlocks(text);
    expect(cleaned).toContain("Good job.");
    expect(cleaned).not.toContain("quiz");
    expect(cleaned).not.toContain(TRUNCATED_REPLY_MARKER);
  });

  it("cuts a block that is still streaming in", () => {
    expect(dropLessonBlocks('Text\n```exercise\n{"instructions": "do')).toBe("Text");
  });

  it("cuts only exercise blocks in the free chat", () => {
    const text = `Text\n\`\`\`exercise\n{"a": 1}\n\`\`\`\n\`\`\`quiz\n{"b": 2}\n\`\`\``;
    const cleaned = dropExerciseBlocks(text);
    expect(cleaned).not.toContain("exercise");
    expect(cleaned).toContain("```quiz");
  });
});

describe("dropEchoedStudentCode", () => {
  const student = "numbers = [1, 2, 3]\ntotal = sum(numbers)\nprint(total)";

  it("removes a block that repeats the student's code, with its lead-in", () => {
    const text = `Your code:\n\n${fence(student)}\n\nIt works.`;
    const cleaned = dropEchoedStudentCode(text, student);
    expect(cleaned).not.toContain("total = sum(numbers)");
    expect(cleaned).toContain("It works.");
  });

  it("ignores trailing spaces when comparing", () => {
    const cleaned = dropEchoedStudentCode(`Text\n\n${fence(`${student}   `)}`, student);
    expect(cleaned).not.toContain("sum(numbers)");
  });

  it("keeps an improved version", () => {
    const improved = "numbers = [1, 2, 3]\ntotal = sum(n * 2 for n in numbers)\nprint(total)";
    expect(dropEchoedStudentCode(fence(improved), student)).toContain("n * 2");
  });
});

describe("dropEmptyOutputSections", () => {
  it("removes an empty block and its short label", () => {
    const cleaned = dropEmptyOutputSections(`Text\n\nOutput:\n${fence("", "")}\n\nMore text`);
    expect(cleaned).not.toContain("Output:");
    expect(cleaned).toContain("More text");
  });

  it("keeps an output that has content", () => {
    const text = `Output:\n${fence("hello", "")}`;
    expect(dropEmptyOutputSections(text)).toBe(text);
  });
});

describe("repairGluedMarkdown", () => {
  it("puts a fence that was opened in the middle of a sentence on its own lines", () => {
    const fixed = repairGluedMarkdown("**Fixed code:** ```python def f(): return 1");
    expect(fixed).toContain("\n```python\ndef f(): return 1\n```");
  });

  it("splits a squashed bullet list", () => {
    const fixed = repairGluedMarkdown("Types: - `a` is a number - `b` is a bool");
    expect(fixed.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(2);
  });

  it("does not touch code inside a real fence or normal text", () => {
    const text = `A - note\n\n${fence("x = a - `b`")}`;
    expect(repairGluedMarkdown(text)).toBe(text);
  });
});

describe("dedentFences", () => {
  it("moves a fence that sits inside a list item to column 0 and dedents its body", () => {
    const text = "2. Fix the call:\n   ```python\n   f(1)\n   if x:\n       g()\n   ```\n3. Next";
    expect(dedentFences(text)).toBe("2. Fix the call:\n\n```python\nf(1)\nif x:\n    g()\n```\n3. Next");
  });

  it("leaves unindented fences alone", () => {
    const text = `Text\n${fence("x = 1")}`;
    expect(dedentFences(text)).toBe(text);
  });
});

describe("codeDunderNames", () => {
  it("shows a bare dunder name as code instead of losing its underscores", () => {
    expect(codeDunderNames("so multiply.__name__ is 'wrapper', see __init__() and __doc__.")).toBe(
      "so `multiply.__name__` is 'wrapper', see `__init__()` and `__doc__`."
    );
  });

  it("leaves code and real bold text alone", () => {
    const text = `\`f.__name__\` and __Note__ and **bold**\n${fence("print(f.__name__)")}`;
    expect(codeDunderNames(text)).toBe(text);
  });
});

describe("replaceInlineLatex", () => {
  it("turns common commands into symbols", () => {
    expect(replaceInlineLatex("a $\\rightarrow$ b and 1 $\\neq$ 2")).toBe("a → b and 1 ≠ 2");
  });

  it("turns a short formula into inline code", () => {
    expect(replaceInlineLatex("the $(N-1)$ step")).toBe("the `(N-1)` step");
  });

  it("leaves currency and code blocks alone", () => {
    expect(replaceInlineLatex("it costs $5 and $6 today")).toBe("it costs $5 and $6 today");
    const code = fence("price = '$x$'");
    expect(replaceInlineLatex(code)).toBe(code);
  });
});

describe("dropCommentOnlyCode", () => {
  it("removes a block with only comments", () => {
    expect(dropCommentOnlyCode(`Text\n\n${fence("# nothing to improve\n")}\n\nEnd`)).not.toContain("nothing to improve");
  });

  it("keeps a block with real code", () => {
    const text = fence("# comment\nx = 1");
    expect(dropCommentOnlyCode(text)).toBe(text);
  });
});

describe("dropLeakedToolCalls", () => {
  it("removes a fenced JSON tool call", () => {
    const text = `Fine.\n\n\`\`\`json\n{"tool_name": "update_progress", "args": {}}\n\`\`\`\n\nDone.`;
    const cleaned = dropLeakedToolCalls(text);
    expect(cleaned).not.toContain("update_progress");
    expect(cleaned).toContain("Done.");
  });

  it("keeps ordinary JSON that names no tool", () => {
    const text = fence('{"name": "Ann"}', "json");
    expect(dropLeakedToolCalls(text)).toBe(text);
  });
});

describe("dropUnrelatedExamples", () => {
  const student = "def total(prices):\n    return sum(prices)\nprint(total([3, 4]))";

  it("removes filler that shares nothing with the student's code", () => {
    const text = `Tip.\n\n${fence("my_variable_name = 10\nprint(my_variable_name)")}`;
    expect(dropUnrelatedExamples(text, student)).not.toContain("my_variable_name");
  });

  it("keeps an example that shares a name with the student's code", () => {
    const text = fence("prices = [1, 2]\nprint(prices)");
    expect(dropUnrelatedExamples(text, student)).toContain("prices");
  });

  it("keeps an alternative that uses a construct", () => {
    const text = fence("squares = [n * n for n in range(3)]");
    expect(dropUnrelatedExamples(text, student)).toContain("squares");
  });

  it("removes nothing when the student's own code has nothing to compare with", () => {
    const text = fence("my_variable_name = 10\nprint(my_variable_name)");
    expect(dropUnrelatedExamples(text, "")).toBe(text);
  });
});

describe("dropOrphanOutput", () => {
  it("removes an output section that follows plain text", () => {
    const cleaned = dropOrphanOutput("Some words.\n\nOutput:\nhello\n\nMore words.");
    expect(cleaned).not.toContain("hello");
    expect(cleaned).toContain("More words.");
  });

  it("keeps an output right after a code block", () => {
    const text = `${fence("print('hello')")}\nOutput:\nhello`;
    expect(dropOrphanOutput(text)).toContain("hello");
  });
});

describe("review cleaning", () => {
  it("prepareReviewText strips lesson blocks and tool calls and dedents fences", () => {
    const raw = `Good.\n\n  \`\`\`python\n  x = 1\n  \`\`\`\n\n\`\`\`exercise\n{"a": 1}\n\`\`\``;
    const cleaned = prepareReviewText(raw);
    expect(cleaned).not.toContain("exercise");
    expect(cleaned).toContain("```python\nx = 1\n```");
  });

  it("finishReviewText drops an echo of the student's code together with its output", () => {
    const student = "x = 5\nprint(x)";
    const text = `${fence(student)}\nOutput:\n5\n\nWell done.`;
    const cleaned = finishReviewText(text, student);
    expect(cleaned).not.toContain("x = 5");
    expect(cleaned).toContain("Well done.");
  });
});

describe("hideOpenFence", () => {
  it("hides a block that is still open", () => {
    expect(hideOpenFence("Text\n\n```python\nx = 1").trim()).toBe("Text");
  });

  it("keeps closed blocks", () => {
    const text = `Text\n\n${fence("x = 1")}`;
    expect(hideOpenFence(text)).toBe(text);
  });
});
