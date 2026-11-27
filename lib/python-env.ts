import fs from "node:fs";
import path from "node:path";

// The libraries of the lessons (NumPy, Pandas, Django, PyTorch, ...) are not part of the system Python, so they live in a
// project-local `.venv` that the server creates at startup (python-venv-setup.ts). Without it plain `python3` is used.
// turbopackIgnore here and below: the path is a runtime matter, and tracing into the venv can break the production build.
const VENV_PYTHON = path.join(/* turbopackIgnore: true */ process.cwd(), ".venv", "bin", "python3");

export const PYTHON_BIN = fs.existsSync(/* turbopackIgnore: true */ VENV_PYTHON) ? VENV_PYTHON : "python3";
