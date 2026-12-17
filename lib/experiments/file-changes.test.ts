import { describe, expect, it } from "vitest";
import { compactDiff, splitReply, withoutFileContents } from "./file-changes";

const REPLY = "I fix it.\n\n```file:main.py\nx = 1\nprint(x)\n```\n\nDone.";

describe("splitReply", () => {
  it("separates the text from the new versions of files", () => {
    expect(splitReply(REPLY)).toEqual([
      { kind: "text", markdown: "I fix it." },
      { kind: "change", path: "main.py", content: "x = 1\nprint(x)\n", complete: true },
      { kind: "text", markdown: "Done." },
    ]);
  });

  it("marks a file that is not closed as incomplete", () => {
    expect(splitReply("```file:main.py\nx = 1")).toEqual([{ kind: "change", path: "main.py", content: "x = 1\n", complete: false }]);
  });

  it("leaves ordinary code blocks in the text", () => {
    const text = "Like this:\n```python\nprint(1)\n```";
    expect(splitReply(text)).toEqual([{ kind: "text", markdown: text }]);
  });

  it("takes spaces around the name and a leading ./ away", () => {
    expect(splitReply("``` file: ./lib/a.py \n1\n```")).toMatchObject([{ path: "lib/a.py" }]);
  });
});

it("keeps old versions of files out of the model's memory", () => {
  expect(withoutFileContents(REPLY)).toBe("I fix it.\n\n[wrote a new version of main.py]\n\nDone.");
});

describe("compactDiff", () => {
  it("shows the changed lines with their surroundings and a gap for the rest", () => {
    const before = "1\n2\n3\n4\n5\n6\n7\n";
    expect(compactDiff(before, before.replace("6", "six")).map((l) => `${l.kind} ${l.text}`)).toEqual([
      "gap ",
      "same 4",
      "same 5",
      "removed 6",
      "added six",
      "same 7",
    ]);
  });

  it("does not count a missing line break at the end as a change", () => {
    expect(compactDiff("a\nb", "A\nb\n").map((l) => `${l.kind} ${l.text}`)).toEqual(["removed a", "added A", "same b"]);
  });

  it("shows a new file as added lines only", () => {
    expect(compactDiff("", "a\nb\n").map((l) => l.kind)).toEqual(["added", "added"]);
  });
});
