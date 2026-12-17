// Next.js calls register() once at server startup (dev and prod, node runtime). It prepares the environment, so that
// nothing here is a manual step in the README (it also reports whether the sandbox and the model are ready): the goal is that `npm run dev` works out of the box on any
// machine with suitable hardware, not just the one it happened to be set up on first:
//
// 1. Creating the project-local Python venv and installing the Libraries curriculum's packages into it
//    (see ensurePythonVenv() in lib/python/venv-setup.ts) — used to be a manual, machine-specific one-time
//    setup step.
// 2. Extracting the offline Python docs (see ensurePythonDocsExtracted() in
//    lib/langchain/tools/local-docs.ts): the ~80MB folder itself isn't committed to git (.gitignore), but
//    the zip archive next to it is (an order of magnitude smaller). If the folder doesn't exist yet (a
//    fresh git clone) but the archive does, we extract it once at startup instead of requiring everyone
//    who clones the repo to run a manual unzip.
// 3. Progress schema migration (migrateAllUsers()/migrateUserSchema() in lib/excel/): if the curriculum
//    (scripts/curriculum-data.ts), the column list (TOPIC_COLUMN_DEFS), or the meta fields
//    (META_FIELD_DEFAULTS) changed since the last run, the changes are smoothly rolled forward onto
//    already-existing user profiles — without this, a user who created a profile before a curriculum
//    change would never see a newly added topic.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { ensurePythonVenv } = await import("@/lib/python/venv-setup");
  const { ensurePythonDocsExtracted } = await import("@/lib/langchain/tools/local-docs");
  const { migrateAllUsers } = await import("@/lib/excel");
  const { resetLogFile } = await import("@/lib/logging/activity-log");
  const { describeIsolation, isolationKind } = await import("@/lib/python/isolation");

  const { exitSoonAfterSignals } = await import("@/lib/utils/shutdown");
  exitSoonAfterSignals();

  // A fresh log file for every server start (see LOG_FILE in lib/logging/activity-log.ts).
  resetLogFile();

  // Runs first and blocks (see ensurePythonVenv's own comment on why) — deliberately before the docs
  // extraction/schema migration below, which are both fast, so the one potentially slow (multi-minute, on
  // a fresh clone only) step doesn't make an otherwise-fast startup look like it hung partway through.
  try {
    const venvResult = ensurePythonVenv();
    if (venvResult.created) console.log(`[python venv] ${venvResult.reason}`);
  } catch (err) {
    console.error("[python venv] setup error at startup:", err);
  }

  // After the venv: the sandbox asks the interpreter where it lives.
  (isolationKind() === "none" ? console.warn : console.log)(`[sandbox] ${describeIsolation()}`);

  // Not awaited: the server must start even when Ollama does not answer.
  void import("@/lib/ollama/status").then(async ({ modelProblem, modelStatus }) => {
    const problem = modelProblem(await modelStatus());
    if (problem) console.warn(`[ollama] ${problem}`);
  });

  // instrumentation.ts runs in a separate Next.js module context (confirmed in practice — in particular
  // with Turbopack in dev mode), which means the in-memory activity-log (see lib/logging/activity-log.ts, used by
  // the "Terminal" panel in the UI) isn't guaranteed to be shared with this context — logEvent() calls made
  // here may never reach the SSE stream. console.log is a reliable channel: it always lands in the
  // server process's standard output, so that's what we rely on here.
  try {
    const docsResult = ensurePythonDocsExtracted();
    if (docsResult.extracted) {
      console.log(`[offline docs] ${docsResult.reason}`);
    }
  } catch (err) {
    console.error("[offline docs] extraction error at startup:", err);
  }

  try {
    console.log("[schema migration] checking user profiles against the current curriculum...");
    await migrateAllUsers();
    console.log("[schema migration] done");
  } catch (err) {
    console.error("[schema migration] error at startup:", err);
  }
}
