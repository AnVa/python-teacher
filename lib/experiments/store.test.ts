import fs from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { useTempDataDir } from "@/test-support/temp-data";

let restore: () => Promise<void>;
let store: typeof import("./store");
let program: typeof import("./program");
let chat: typeof import("./chat");
let count = 0;
let name = "";

beforeAll(async () => {
  restore = (await useTempDataDir()).restore;
  await (await import("@/lib/excel")).createUser("ann", "Ann");
  store = await import("./store");
  program = await import("./program");
  chat = await import("./chat");
});
afterAll(() => restore());
beforeEach(async () => {
  name = `exp ${++count}`;
  await store.createExperiment("ann", name);
});

const write = (file: string, text: string) => store.writeExperimentFile("ann", name, file, text);
const paths = async () => (await store.listFiles("ann", name)).map((e) => e.path);
const fails = (operation: Promise<unknown>, code: string) => expect(operation).rejects.toMatchObject({ code });

describe("experiments", () => {
  it("start with a runnable main.py in a folder of the same name", async () => {
    expect(path.basename(await store.experimentDir("ann", name))).toBe(name);
    expect(await store.readExperimentFile("ann", name, "main.py")).toContain("print");
  });

  it("refuse a taken name, also in another case", async () => {
    await fails(store.createExperiment("ann", name), "exists");
    await fails(store.createExperiment("ann", name.toUpperCase()), "exists");
    const race = await Promise.allSettled([store.createExperiment("ann", "race"), store.createExperiment("ann", "race")]);
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("refuse names that leave the folder and profiles that do not exist", async () => {
    await fails(store.createExperiment("ann", "../x"), "invalid-name");
    await fails(store.deleteExperiment("ann", ".."), "invalid-name");
    await fails(store.createExperiment("nobody", "x"), "not-found");
    await fails(store.listExperiments("../ann"), "not-found");
  });

  it("are listed and deleted with everything in them", async () => {
    await write("a/b.py", "1");
    expect((await store.listExperiments("ann")).map((e) => e.name)).toContain(name);
    await store.deleteExperiment("ann", name);
    expect((await store.listExperiments("ann")).map((e) => e.name)).not.toContain(name);
    await fails(store.deleteExperiment("ann", name), "not-found");
  });
});

describe("files of an experiment", () => {
  it("are listed as a tree, folders first", async () => {
    await store.createEntry("ann", name, { path: "lib", kind: "folder" });
    await store.createEntry("ann", name, { path: "lib/b.py", kind: "file" });
    await write("a.txt", "");
    await write("__pycache__/x.pyc", "");
    expect(await paths()).toEqual(["lib", "lib/b.py", "a.txt", "main.py"]);
  });

  it("are not created over another one or in a missing folder", async () => {
    await fails(store.createEntry("ann", name, { path: "MAIN.py", kind: "file" }), "exists");
    await fails(store.createEntry("ann", name, { path: "none/a.py", kind: "file" }), "not-found");
    await fails(store.createEntry("ann", name, { path: "../a.py", kind: "file" }), "invalid-name");
  });

  it("are renamed, moved and deleted", async () => {
    await write("a.py", "1");
    await store.renameEntry("ann", name, "a.py", "b.py");
    await fails(store.renameEntry("ann", name, "b.py", "main.py"), "exists");
    await fails(store.renameEntry("ann", name, "gone.py", "x.py"), "not-found");
    await store.deleteEntry("ann", name, "main.py");
    expect(await paths()).toEqual(["b.py"]);
    await fails(store.deleteEntry("ann", name, "main.py"), "not-found");
  });

  it("are read only when they are text of a reasonable size", async () => {
    const dir = await store.experimentDir("ann", name);
    await fs.writeFile(path.join(dir, "a.png"), Buffer.from([0x89, 0x50, 0xff, 0]));
    await fs.writeFile(path.join(dir, "big.txt"), "x".repeat(store.MAX_FILE_BYTES + 1));
    await fails(store.readExperimentFile("ann", name, "a.png"), "not-text");
    await fails(store.readExperimentFile("ann", name, "big.txt"), "too-large");
    await fails(write("big2.txt", "x".repeat(store.MAX_FILE_BYTES + 1)), "too-large");
    await fails(store.readExperimentFile("ann", name, "none"), "not-found");
  });

  it.skipIf(process.platform === "win32")("never lead out through a link a program left", async () => {
    const dir = await store.experimentDir("ann", name);
    await fs.symlink("/etc", path.join(dir, "etc"));
    await fs.symlink("/etc/hostname", path.join(dir, "host"));
    expect(await paths()).toEqual(["main.py"]);
    await fails(store.readExperimentFile("ann", name, "host"), "not-found");
    await fails(write("etc/x", "1"), "not-found");
    await fails(store.deleteEntry("ann", name, "etc"), "not-found");
  });
});

describe("loadProgram", () => {
  it("collects the code of all scripts and the names they can import from each other", async () => {
    await write("tools/shapes.py", "import numpy");
    const loaded = await program.loadProgram({ user: "ann", name, path: "main.py" });
    expect(loaded.code).toContain("import numpy");
    expect(loaded.ownModules).toEqual(expect.arrayContaining(["tools", "shapes", "main"]));
    expect(loaded.program.scriptPath).toBe(path.join(loaded.program.projectDir, "main.py"));
    await fails(program.loadProgram({ user: "ann", name, path: "none.py" }), "not-found");
  });
});

describe("collectFiles", () => {
  it("puts the open file first and only names what cannot be shown", async () => {
    await write("z.py", "z");
    await write("huge.txt", "x".repeat(100_000));
    const { files, otherPaths } = await chat.collectFiles("ann", name, "z.py");
    expect(files.map((f) => f.path)).toEqual(["z.py", "main.py"]);
    expect(otherPaths).toEqual(["huge.txt"]);
  });

  it("gives the beginning of an open file that is too long", async () => {
    await write("huge.txt", "x".repeat(100_000));
    const { files } = await chat.collectFiles("ann", name, "huge.txt");
    expect(files[0]).toMatchObject({ path: "huge.txt", cut: true });
  });
});
