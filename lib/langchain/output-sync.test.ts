import { describe, expect, it } from "vitest";
import { syncFinalOutputComment, syncOutputCommentPerPrint, syncOutputSection, syncPrintComments } from "./output-sync";

describe("syncOutputSection", () => {
  it("replaces the model's claimed output with what the program really printed", () => {
    const gap = "Output:\n```text\n1 2 3\n```\nNote.";
    expect(syncOutputSection(gap, "1\n2\n3\n")).toBe("Output:\n```text\n1\n2\n3\n```\nNote.");
  });

  it("fences a plain-line output", () => {
    expect(syncOutputSection("Output:\nwrong\n\nText", "right\n")).toBe("Output:\n```text\nright\n```\n\nText");
  });

  it("leaves the text alone when the program printed nothing", () => {
    const gap = "Output:\n```text\nsomething\n```";
    expect(syncOutputSection(gap, "")).toBe(gap);
    expect(syncOutputSection(gap, "\n  \n")).toBe(gap);
  });

  it("leaves text without an output label alone", () => {
    expect(syncOutputSection("Just prose.", "5")).toBe("Just prose.");
  });

  it("does not guess when the fence is not closed", () => {
    const gap = "Output:\n```text\nunfinished";
    expect(syncOutputSection(gap, "5")).toBe(gap);
  });

  it("does not replace a label that is followed by prose", () => {
    const gap = "Output:\n- an explanation";
    expect(syncOutputSection(gap, "5")).toBe(gap);
  });
});

describe("syncPrintComments", () => {
  it("corrects an output comment that disagrees with the real output", () => {
    const code = "print(1 + 1)  # Output: 3\nprint('hi')  # Output: hi";
    expect(syncPrintComments(code, "2\nhi\n")).toBe("print(1 + 1)  # → 2\nprint('hi')  # Output: hi");
  });

  it("leaves a comment that already contains the real output", () => {
    const code = "print(2)  # prints 2";
    expect(syncPrintComments(code, "2")).toBe(code);
  });

  it("does not touch comments that make no claim about the output", () => {
    const code = "print(2)  # simple";
    expect(syncPrintComments(code, "2")).toBe(code);
  });

  it("does nothing when the number of prints and printed lines differ", () => {
    const code = "print(1)  # Output: 9\nprint(2)  # Output: 9";
    expect(syncPrintComments(code, "1")).toBe(code);
  });

  it("does nothing for prints with end, sep or newlines in them", () => {
    const code = "print('a', end='')  # Output: wrong";
    expect(syncPrintComments(code, "a")).toBe(code);
  });

  it("does not take a # inside a string for a comment", () => {
    const code = "print('#1')  # Output: 5";
    expect(syncPrintComments(code, "#1")).toBe("print('#1')  # → #1");
  });
});

describe("syncFinalOutputComment", () => {
  it("replaces a wrong output block at the end of the code, of one line or several", () => {
    expect(syncFinalOutputComment("print(s[::2])\n# Output: Hloyhn", "HloPto\n")).toBe("print(s[::2])\n# Output: HloPto");
    expect(syncFinalOutputComment("f()\n# Output:\n# a\n# c\n", "a\nb\n")).toBe("f()\n# Output:\n# a\n# b\n");
    expect(syncFinalOutputComment("f()\n# Вывод: 1", "2\n")).toBe("f()\n# Вывод: 2");
  });

  it("shortens a very long output", () => {
    const result = syncFinalOutputComment("f()\n# Output: 1", Array.from({ length: 30 }, (_, i) => String(i)).join("\n"));
    expect(result.split("\n")).toHaveLength(23);
    expect(result.endsWith("# 19\n# ...")).toBe(true);
  });

  it.each([
    ["there is no output comment", "print(1)\n# the end", "1\n"],
    ["code follows it", "print(1)\n# Output: 2\nprint(2)", "1\n2\n"],
    ["there are several, each about its own line", "f()\n# Output: 1\n# Output: 2", "1\n3\n"],
    ["nothing was printed", "x = 1\n# Output: 1", ""],
  ])("leaves the code alone when %s", (_case, code, stdout) => {
    expect(syncFinalOutputComment(code, stdout)).toBe(code);
  });
});

describe("syncOutputCommentPerPrint", () => {
  it("corrects the comment under each print", () => {
    const code = "print(s[1:])\n# Output: ello\nprint(s[::2])\n# Output: Hol";
    expect(syncOutputCommentPerPrint(code, "ello\nHlo\n")).toBe("print(s[1:])\n# Output: ello\nprint(s[::2])\n# Output: Hlo");
  });

  it("leaves the code alone when a print and its comment cannot be matched", () => {
    const inLoop = "for i in range(2):\n    print(i)\n# Output: 0\nprint(5)\n# Output: 6";
    expect(syncOutputCommentPerPrint(inLoop, "0\n1\n5\n")).toBe(inLoop);
  });
});
