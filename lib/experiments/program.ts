import type { ProjectProgram } from "@/lib/python/session";
import { listFiles, locateProgram, readExperimentFile } from "./store";
import type { ProgramRequest } from "./types";

// Names that `import` finds in the experiment itself: its .py files and folders.
export function moduleNames(paths: string[]): string[] {
  return [...new Set(paths.flatMap((p) => p.split("/")).map((part) => part.replace(/\.py$/, "")))];
}

// One script of an experiment, ready to run, with the code of all its Python files: any of them can import a library.
export async function loadProgram({
  user,
  name,
  path,
}: ProgramRequest): Promise<{ program: ProjectProgram; code: string; ownModules: string[] }> {
  const program = await locateProgram(String(user), String(name), String(path));
  const paths = (await listFiles(user, name)).map((entry) => entry.path);
  const sources = await Promise.all(paths.filter((p) => p.endsWith(".py")).map((p) => readExperimentFile(user, name, p).catch(() => "")));
  return { program, code: sources.join("\n"), ownModules: moduleNames(paths) };
}
