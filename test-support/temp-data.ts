import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// The app keeps its files under `<working directory>/data` and `<working directory>/logs`, fixed when a module is first loaded. A test
// that touches them works in a temporary directory with a copy of the master template: call this in `beforeAll`, import the modules
// under test afterwards (`await import(...)`), and call `restore` in `afterAll`.
export async function useTempDataDir(): Promise<{ dir: string; restore: () => Promise<void> }> {
  const original = process.cwd();
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "python-teacher-test-"));
  await fsp.mkdir(path.join(dir, "data", "templates"), { recursive: true });
  await fsp.copyFile(
    path.join(original, "data", "templates", "master_topics.xlsx"),
    path.join(dir, "data", "templates", "master_topics.xlsx")
  );
  process.chdir(dir);
  return {
    dir,
    restore: async () => {
      process.chdir(original);
      await fsp.rm(dir, { recursive: true, force: true });
    },
  };
}
