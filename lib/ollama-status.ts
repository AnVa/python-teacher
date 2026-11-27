import { OLLAMA_BASE_URL, OLLAMA_MODEL } from "./ollama-config";

export interface ModelStatus {
  loaded: boolean;
  ollamaDown: boolean;
  // Ollama runs but the configured model was never pulled.
  missing: boolean;
}

const wanted = OLLAMA_MODEL.includes(":") ? OLLAMA_MODEL : `${OLLAMA_MODEL}:latest`;

async function listModels(path: "ps" | "tags"): Promise<string[]> {
  const res = await fetch(`${OLLAMA_BASE_URL}/api/${path}`, { signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
  const data = (await res.json()) as { models?: { name?: string; model?: string }[] };
  return (data.models ?? []).flatMap((m) => [m.name ?? "", m.model ?? ""]);
}

export async function modelStatus(): Promise<ModelStatus> {
  try {
    if ((await listModels("ps")).includes(wanted)) return { loaded: true, ollamaDown: false, missing: false };
    return { loaded: false, ollamaDown: false, missing: !(await listModels("tags")).includes(wanted) };
  } catch {
    return { loaded: false, ollamaDown: true, missing: false };
  }
}

// What the person has to do before the tutor can answer, or null when nothing.
export function modelProblem(status: ModelStatus): string | null {
  if (status.ollamaDown) return `Ollama is not reachable at ${OLLAMA_BASE_URL}. Install it from ollama.com and start it.`;
  return status.missing ? `The model ${OLLAMA_MODEL} is not installed. Run: ollama pull ${OLLAMA_MODEL}` : null;
}
