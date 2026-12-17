import { spawn } from "node:child_process";
import { shared } from "../utils/shared-state";
import { PYTHON_BIN } from "./env";

// Maps a Python import name to its pip package name, for every third-party library the curriculum
// actually covers (scripts/curriculum-data.ts's libraryTopics) — the two differ for several of them (e.g.
// `import sklearn` but `pip install scikit-learn`). Deliberately an ALLOWLIST, not "install whatever the
// code tried to import": the model choosing an arbitrary package name to auto-install on this machine would
// be a real supply-chain risk (a typo'd or hallucinated import name could resolve to an unrelated, even
// malicious, PyPI package) — restricting to names the curriculum itself references keeps this to packages
// that are already a known, intentional part of this app's teaching plan.
// tkinter is deliberately NOT here — it's not a pip package at all (it needs the OS-level Tk bindings for
// the exact Python build in use, e.g. `brew install python-tk@3.11` — see the venv setup docs in README.md/
// docs/DECISIONS.md); attempting `pip install tkinter` would just fail without helping.
export const ALLOWLISTED_IMPORT_TO_PACKAGE: Record<string, string> = {
  numpy: "numpy",
  pandas: "pandas",
  matplotlib: "matplotlib",
  seaborn: "seaborn",
  PIL: "pillow",
  django: "django",
  rest_framework: "djangorestframework",
  fastapi: "fastapi",
  pydantic: "pydantic",
  uvicorn: "uvicorn",
  flask: "flask",
  sklearn: "scikit-learn",
  torch: "torch",
  torchvision: "torchvision",
  openpyxl: "openpyxl",
  pygame: "pygame",
  // Common libraries that show up in lesson examples (HTTP calls, parsing, config files) — still a fixed,
  // reviewed list, never "whatever the code imported".
  requests: "requests",
  bs4: "beautifulsoup4",
  yaml: "pyyaml",
  scipy: "scipy",
  dateutil: "python-dateutil",
  tqdm: "tqdm",
  pytest: "pytest",
  sqlalchemy: "sqlalchemy",
  alembic: "alembic",
  aiohttp: "aiohttp",
  httpx: "httpx",
  httpx2: "httpx2",
  websockets: "websockets",
  jinja2: "jinja2",
  click: "click",
  typer: "typer",
  bcrypt: "bcrypt",
  coverage: "coverage",
  Cython: "cython",
  numba: "numba",
  mypy: "mypy",
  ruff: "ruff",
  flake8: "flake8",
  black: "black",
  pylint: "pylint",
  // Large; installed when a program first imports them (the lesson about GUI libraries beyond Tkinter).
  PySide6: "PySide6",
  PyQt6: "PyQt6",
  kivy: "kivy",
};

// Only the TOP-LEVEL package name is captured (up to the first quote or dot) — a submodule import failure
// like "No module named 'django.db.models'; 'django' is not a package" still needs `django` installed, not
// some non-existent "django.db.models" package.
const MODULE_NOT_FOUND_RE = /No module named '([^'.]+)/;

export function extractMissingModule(stderr: string): string | null {
  const match = MODULE_NOT_FOUND_RE.exec(stderr);
  return match ? match[1] : null;
}

// Large packages (torch in particular) can genuinely take minutes on a fresh install — generous but bounded,
// matching the "local, single-user tool" tolerance already established for other slow paths in this app
// (see docs/DECISIONS.md on prefetch generation times) rather than the 10s ceiling used for running student code.
const INSTALL_TIMEOUT_MS = 5 * 60_000;

export interface InstallResult {
  ok: boolean;
  output: string;
}

// One at a time: a lesson's background check and the student's run can need a package at the same moment, and two pips at work in one environment
// can break it.
const queue = shared("pip-queue", () => ({ last: Promise.resolve() as Promise<unknown> }));

export function installPackage(packageName: string): Promise<InstallResult> {
  const install = queue.last.then(() => runPip(packageName));
  queue.last = install;
  return install;
}

function runPip(packageName: string): Promise<InstallResult> {
  return new Promise((resolve) => {
    const child = spawn(PYTHON_BIN, ["-m", "pip", "install", packageName]);
    let output = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, INSTALL_TIMEOUT_MS);

    child.stdout.on("data", (chunk) => (output += chunk.toString()));
    child.stderr.on("data", (chunk) => (output += chunk.toString()));

    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolve({
        ok: exitCode === 0,
        output: timedOut ? output + "\n[Install timed out]" : output,
      });
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ ok: false, output: `Failed to launch pip: ${err.message}` });
    });
  });
}

// Import names at the start of a line: `import x`, `import x.y`, `from x import ...` (top-level name only).
const IMPORT_LINE_RE = /^\s*(?:import|from)\s+([A-Za-z_]\w*)/gm;

export function topLevelImports(code: string): string[] {
  return [...new Set([...code.matchAll(IMPORT_LINE_RE)].map((m) => m[1]))];
}

// Asks the interpreter which names can't be found WITHOUT importing them (importlib.util.find_spec) — so
// checking a long list of imports costs one short process, and heavy libraries like torch aren't loaded.
const FIND_MISSING_SCRIPT = [
  "import importlib.util, sys",
  "for name in sys.argv[1:]:",
  "    try:",
  "        found = importlib.util.find_spec(name) is not None",
  "    except Exception:",
  "        found = False",
  "    if not found:",
  "        print(name)",
].join("\n");

async function findMissingImports(names: string[]): Promise<string[]> {
  if (names.length === 0) return [];
  return new Promise((resolve) => {
    const child = spawn(PYTHON_BIN, ["-c", FIND_MISSING_SCRIPT, ...names]);
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk.toString()));
    child.on("close", () =>
      resolve(
        out
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean)
      )
    );
    child.on("error", () => resolve([]));
  });
}

export interface DependencyNotice {
  kind: "installed" | "failed" | "unlisted";
  name: string;
  detail?: string;
}

// Before running code: installs the packages its imports need, if they are on the list above, and reports what
// happened so the student sees it (the console prints these lines before the program's own output). Anything else is
// only reported: installing a package runs its author's code with no sandbox, and a name the model made up can belong
// to somebody malicious.
// `ownModules`: modules of the program itself (the other files of an experiment).
export async function ensureDependencies(code: string, ownModules: string[] = []): Promise<DependencyNotice[]> {
  const missing = await findMissingImports(topLevelImports(code).filter((name) => !ownModules.includes(name)));
  const notices: DependencyNotice[] = [];
  for (const name of missing) {
    if (!Object.hasOwn(ALLOWLISTED_IMPORT_TO_PACKAGE, name)) {
      notices.push({ kind: "unlisted", name });
      continue;
    }
    const packageName = ALLOWLISTED_IMPORT_TO_PACKAGE[name];
    const install = await installPackage(packageName);
    notices.push(
      install.ok
        ? { kind: "installed", name: packageName }
        : { kind: "failed", name: packageName, detail: install.output.trim().split("\n").slice(-1)[0] }
    );
  }
  return notices;
}

export function describeNotice(n: DependencyNotice): string {
  if (n.kind === "installed") return `📦 installed '${n.name}' — running the code`;
  if (n.kind === "unlisted") {
    return `📦 '${n.name}' is not installed, and the app installs only the libraries of its lessons. If you trust it: .venv/bin/pip install ${n.name}`;
  }
  return `📦 could not install '${n.name}'${n.detail ? `: ${n.detail}` : ""}`;
}
