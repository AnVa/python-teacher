import { describe, expect, it } from "vitest";
import { applyReplyChanges, type ChangeableFiles, undoChange, writeChange } from "./apply-changes";
import { ExperimentRequestError } from "./client";
import type { ReplyPart } from "./file-changes";

function memoryFiles(initial: Record<string, string>) {
  const content = new Map(Object.entries(initial));
  const files: ChangeableFiles = {
    read: async (path) => {
      const text = content.get(path);
      if (text === undefined) throw new ExperimentRequestError("not-found");
      return text;
    },
    write: async (path, text) => {
      if (path.includes("..")) throw new ExperimentRequestError("invalid-name");
      content.set(path, text);
    },
    remove: async (path) => {
      if (!content.delete(path)) throw new ExperimentRequestError("not-found");
    },
  };
  return { content, files };
}
const change = (path: string, content: string, complete = true): ReplyPart => ({ kind: "change", path, content, complete });
const never = () => false;

describe("applyReplyChanges", () => {
  it("saves changed and new files at once and remembers what was there", async () => {
    const { content, files } = memoryFiles({ "main.py": "old\n" });
    const parts: ReplyPart[] = [{ kind: "text", markdown: "ok" }, change("main.py", "new\n"), change("b.py", "b\n")];
    expect(await applyReplyChanges(parts, files, never)).toEqual([
      { path: "main.py", before: "old\n", after: "new\n", status: "applied" },
      { path: "b.py", before: null, after: "b\n", status: "applied" },
    ]);
    expect(Object.fromEntries(content)).toEqual({ "main.py": "new\n", "b.py": "b\n" });
  });

  it("does not touch a file the student edited meanwhile, nor one that was cut off", async () => {
    const { content, files } = memoryFiles({ "a.py": "mine\n", "b.py": "b\n" });
    const result = await applyReplyChanges([change("a.py", "x\n"), change("b.py", "y\n", false)], files, (path) => path === "a.py");
    expect(result.map((c) => c.status)).toEqual(["conflict", "cut-off"]);
    expect(Object.fromEntries(content)).toEqual({ "a.py": "mine\n", "b.py": "b\n" });
  });

  it("applies a change that waited for the student's decision", async () => {
    const { content, files } = memoryFiles({ "a.py": "mine\n" });
    const [conflict] = await applyReplyChanges([change("a.py", "x\n")], files, () => true);
    expect(await writeChange(files, conflict)).toMatchObject({ before: "mine\n", status: "applied" });
    expect(content.get("a.py")).toBe("x\n");
  });

  it("reports a file that did not change and one that could not be saved", async () => {
    const { files } = memoryFiles({ "a.py": "x\n" });
    const result = await applyReplyChanges([change("a.py", "x\n"), change("../b.py", "y\n")], files, never);
    expect(result.map((c) => c.status)).toEqual(["unchanged", "failed"]);
  });
});

describe("undoChange", () => {
  it("brings the old text back and removes a file that did not exist", async () => {
    const { content, files } = memoryFiles({ "a.py": "old\n" });
    const changes = await applyReplyChanges([change("a.py", "new\n"), change("b.py", "b\n")], files, never);
    for (const c of changes) expect((await undoChange(files, c)).status).toBe("undone");
    expect(Object.fromEntries(content)).toEqual({ "a.py": "old\n" });
  });

  it("is fine with a new file that is already deleted", async () => {
    const { files } = memoryFiles({});
    expect((await undoChange(files, { path: "b.py", before: null, after: "b\n", status: "applied" })).status).toBe("undone");
  });
});
