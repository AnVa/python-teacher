import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

// Creates the project's `.venv` with the libraries of the lessons at server startup (instrumentation.ts), so that
// `npm run dev` works on a fresh clone with no manual setup. On later starts it does nothing, except installing libraries
// newly added to the list and recreating a venv that no longer runs. Plain `python3` is used (PYTHON_VENV_BASE overrides
// it): pinning a minor version would assume it is installed.
const VENV_DIR = path.join(/* turbopackIgnore: true */ process.cwd(), ".venv");
const VENV_PYTHON = path.join(VENV_DIR, "bin", "python3");
const PYTHON_BASE = process.env.PYTHON_VENV_BASE || "python3";

// The full Libraries curriculum's package set (see scripts/curriculum-data.ts's libraryTopics and
// lib/python-packages.ts's own allowlist, which this list should stay in sync with) — everything EXCEPT
// pygame, deliberately: pygame needs system-level SDL development headers (`sdl-config`) to build from
// source on a Python version new enough that no prebuilt wheel exists yet, and there's no way to guarantee
// those are installed on an arbitrary machine without sudo. If they happen to be present, a student's own
// first `import pygame` will still succeed via the existing per-import auto-install safety net in
// lib/python-packages.ts; if not, that same safety net surfaces a clear error instead of this one startup
// step failing outright and silently skipping every other package behind it in the same pip invocation.
const PACKAGES = [
  "numpy",
  "pandas",
  "matplotlib",
  "seaborn",
  "pillow",
  "pydantic",
  "flask",
  "fastapi",
  "uvicorn[standard]",
  "django",
  "djangorestframework",
  "scikit-learn",
  "openpyxl",
  // FastAPI's TestClient needs an HTTP client; Starlette asks for httpx2 and still accepts httpx.
  "httpx",
  "httpx2",
  "torch",
  "torchvision",
  // Covers "Linters, formatters, typing" (PY-CLI-04) and the other topics that mention mypy (PY-BASIC-15,
  // PY-TYPING-03) — without these, an example that invokes one of these tools fails the same way
  // NumPy/Pandas would without the rest of this list.
  "mypy",
  "ruff",
  "flake8",
  "black",
  "pylint",
  "pytest",
];

export interface EnsurePythonVenvResult {
  created: boolean;
  reason: string;
}

// What was last installed from PACKAGES, kept inside the venv: when the list grows (a new version of the app), an
// existing venv gets the new packages too.
const INSTALLED_STAMP = path.join(VENV_DIR, "lesson-packages.json");

// Returns the packages that could not be installed.
function installPackages(): string[] {
  const install = (packages: string[]) =>
    spawnSync(/* turbopackIgnore: true */ VENV_PYTHON, ["-m", "pip", "install", "--quiet", "--disable-pip-version-check", ...packages], {
      stdio: "inherit",
    }).status === 0;
  // pip installs all or nothing, and one package without a build for a very new Python would leave the venv empty.
  const failed = install(PACKAGES) ? [] : PACKAGES.filter((name) => !install([name]));
  if (failed.length === 0) fs.writeFileSync(/* turbopackIgnore: true */ INSTALLED_STAMP, JSON.stringify(PACKAGES));
  else console.error(`[python venv] not installed: ${failed.join(", ")} — the lessons that use them will report a missing module`);
  return failed;
}

function listIsInstalled(): boolean {
  try {
    return fs.readFileSync(/* turbopackIgnore: true */ INSTALLED_STAMP, "utf-8") === JSON.stringify(PACKAGES);
  } catch {
    return false;
  }
}

// Called once at server startup, same spot/pattern as ensurePythonDocsExtracted(). Blocking (spawnSync) is
// deliberate: the whole point is "it just works on `npm run dev`," so the alternative — starting the
// server immediately and installing in the background — would leave every Libraries-topic example failing
// with ModuleNotFoundError for however long the install takes, with no clear signal to the developer about
// why. `stdio: "inherit"` surfaces pip's own real progress output directly in the terminal running
// `npm run dev`, instead of a silent multi-minute pause.
export function ensurePythonVenv(): EnsurePythonVenvResult {
  if (fs.existsSync(/* turbopackIgnore: true */ VENV_PYTHON)) {
    // Existing, but is it actually RUNNABLE? `--copies` (below) makes `.venv/bin/python3` a frozen BINARY
    // COPY of the system interpreter rather than a symlink to it — deliberate, to dodge a Turbopack build
    // crash on an out-of-root symlink (see that comment below), but it means this copy keeps a hard
    // dependency on the exact shared library the system interpreter linked against at the moment the venv
    // was created (e.g. libpython3.14.so.1.0). If the system's own Python is later upgraded in place (a
    // plain OS update, confirmed live on Fedora: 3.14 → 3.15) and the OLD shared library is removed as part
    // of that upgrade, this copy breaks with "cannot open shared object file" — not a venv-creation
    // failure, so the `fs.existsSync` check above alone can't catch it. A symlinked venv wouldn't have this
    // problem (it would just transparently start resolving to the upgraded interpreter), but that's exactly
    // the symlink shape that crashes `next build` — so instead of avoiding `--copies`, detect a broken copy
    // here and recreate it, rather than leaving a silently broken interpreter for every library-topic
    // example to fail against until a human notices the confusing error inside the app itself.
    const health = spawnSync(/* turbopackIgnore: true */ VENV_PYTHON, ["--version"]);
    if (health.status === 0) {
      if (listIsInstalled()) return { created: false, reason: "venv already exists and works" };
      console.log("[python venv] installing the lesson libraries that are missing...");
      installPackages();
      return { created: false, reason: "venv updated" };
    }
    const reason = health.error?.message ?? (health.stderr?.toString().trim() || `exit code ${health.status}`);
    console.error(
      `[python venv] existing .venv is broken (${reason}) — recreating it from scratch (likely the system Python was upgraded since .venv was created)...`
    );
    fs.rmSync(/* turbopackIgnore: true */ VENV_DIR, { recursive: true, force: true });
  }

  console.log(`[python venv] no working .venv found — creating one with '${PYTHON_BASE}' (this can take a few minutes the first time)...`);
  // --copies (not the POSIX default of symlinking .venv/bin/python* to the base interpreter, e.g.
  // /usr/bin/python3) is deliberate: a symlink that escapes the project root this way crashes `next build`
  // outright — confirmed live: "Symlink [...]/.venv/bin/python is invalid, it points out of the filesystem
  // root" (Turbopack's module-graph construction for instrumentation.ts tries to resolve the whole .venv
  // directory as an asset reference and hard-fails on that one escaping symlink, regardless of the
  // turbopackIgnore annotations on the individual fs/spawnSync calls below — those only affect bundling,
  // not this separate graph-construction step). A handful of extra KB per binary copy is a trivial cost
  // next to "the production build cannot run at all."
  const createResult = spawnSync(/*turbopackIgnore: true*/ PYTHON_BASE, ["-m", "venv", "--copies", VENV_DIR], {
    stdio: "inherit",
  });
  if (createResult.status !== 0 || createResult.error) {
    // Best-effort only, same tolerance as the offline-docs extraction: if venv creation fails (e.g. the
    // python3-venv system package isn't installed on this particular machine), PYTHON_BIN in
    // lib/python-env.ts already falls back to plain "python3" — nothing breaks, Libraries-topic examples
    // just won't have their packages pre-installed until this is fixed and the server restarted.
    const reason = createResult.error?.message ?? `exit code ${createResult.status}`;
    console.error(
      `[python venv] failed to create .venv (${reason}) — library-topic examples will fail with ModuleNotFoundError until this is fixed and the server is restarted`
    );
    return { created: false, reason: `venv creation failed: ${reason}` };
  }

  console.log(`[python venv] installing ${PACKAGES.length} packages (excluding pygame — see this file's own comment)...`);
  const failed = installPackages();
  if (failed.length > 0) return { created: true, reason: `venv created, without: ${failed.join(", ")}` };

  console.log("[python venv] setup complete.");
  return { created: true, reason: `created .venv and installed ${PACKAGES.length} packages` };
}
