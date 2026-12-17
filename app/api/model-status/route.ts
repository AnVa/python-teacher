import { NextResponse } from "next/server";
import { OLLAMA_BASE_URL, OLLAMA_KEEP_ALIVE, OLLAMA_MODEL, OLLAMA_NUM_CTX } from "@/lib/langchain/agent";
import { logEvent } from "@/lib/logging/activity-log";
import { modelProblem, modelStatus } from "@/lib/ollama/status";

// Whether the tutor model is ready. Ollama unloads an idle model after OLLAMA_KEEP_ALIVE (see lib/ollama/config.ts);
// the next request then first has to load it back (tens of seconds). The lesson page polls this while it waits so it can
// say "the model is loading", and the home page shows what is missing on a new computer.
async function status() {
  const current = await modelStatus();
  return { ...current, problem: modelProblem(current) };
}

export async function GET() {
  return NextResponse.json(await status());
}

// Preload: if the model isn't in memory, ask Ollama to load it now (a generate request with no prompt only
// loads the model) without waiting for it — called when the home page / a lesson page opens, so the load
// overlaps with the student picking a profile or reading, instead of starting only with the first real
// chat request. In-process flag avoids stacking duplicate load requests.
let warming = false;

export async function POST() {
  const current = await status();
  if (current.loaded || current.ollamaDown || current.missing || warming) return NextResponse.json({ ...current, warming });
  warming = true;
  const started = Date.now();
  logEvent(`model ${OLLAMA_MODEL} is not loaded — loading it into memory in the background`);
  fetch(`${OLLAMA_BASE_URL}/api/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // Must be a real number (or a duration string), not a numeric string — see OLLAMA_KEEP_ALIVE.
    // Same num_ctx as the tutor agent: Ollama reloads a model whose loaded context size differs from the
    // request's, so preloading with the default would just be thrown away on the first real chat request.
    body: JSON.stringify({ model: OLLAMA_MODEL, keep_alive: OLLAMA_KEEP_ALIVE, options: { num_ctx: OLLAMA_NUM_CTX } }),
  })
    .then(async (res) => {
      await res.text();
      logEvent(`model ${OLLAMA_MODEL} loaded in ${((Date.now() - started) / 1000).toFixed(1)}s`, res.ok ? "success" : "error");
    })
    .catch((err) => logEvent(`model ${OLLAMA_MODEL} failed to load: ${err instanceof Error ? err.message : err}`, "error"))
    .finally(() => {
      warming = false;
    });
  return NextResponse.json({ ...current, warming: true });
}
