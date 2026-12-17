import { describe, expect, it } from "vitest";
import { baseName, editorLanguage, firstFile, isInside, joinPath, movedPath, parentOf, scriptToRun, visibleEntries } from "./paths";
import type { FileEntry } from "./types";

const entries: FileEntry[] = [
  { path: "lib", kind: "folder" },
  { path: "lib/a.py", kind: "file" },
  { path: "library.py", kind: "file" },
  { path: "main.py", kind: "file" },
];

describe("paths", () => {
  it("are split and joined", () => {
    expect([baseName("a/b.py"), baseName("b.py"), parentOf("a/b/c.py"), parentOf("c.py")]).toEqual(["b.py", "b.py", "a/b", ""]);
    expect([joinPath("", "x"), joinPath("a", "x")]).toEqual(["x", "a/x"]);
  });

  it("know what is inside a folder and where it moves with it", () => {
    expect([isInside("lib/a.py", "lib"), isInside("library.py", "lib")]).toEqual([true, false]);
    expect([movedPath("lib/a.py", "lib", "x"), movedPath("library.py", "lib", "x"), movedPath("a.py", "a.py", "b.py")]).toEqual([
      "x/a.py",
      "library.py",
      "b.py",
    ]);
  });
});

it("opens main.py first, or any file when there is none", () => {
  expect(firstFile(entries)).toBe("main.py");
  expect(firstFile(entries.slice(0, 2))).toBe("lib/a.py");
  expect(firstFile([])).toBeNull();
});

it("runs the open script, and main.py while another kind of file is open", () => {
  expect(scriptToRun("lib/a.py", entries)).toBe("lib/a.py");
  expect(scriptToRun("notes.txt", entries)).toBe("main.py");
  expect(scriptToRun("notes.txt", [])).toBeNull();
});

it("hides what is in a collapsed folder but not the folder", () => {
  expect(visibleEntries(entries, new Set(["lib"])).map((e) => e.path)).toEqual(["lib", "library.py", "main.py"]);
});

it("chooses the editor's language by the extension", () => {
  expect([editorLanguage("a/B.PY"), editorLanguage("x.json"), editorLanguage("notes")]).toEqual(["python", "json", "plaintext"]);
});
