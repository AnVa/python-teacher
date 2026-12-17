import { ChatOllama } from "@langchain/ollama";
import { logEvent } from "../logging/activity-log";

// Single source of Ollama connection settings for EVERY model call in the app — the tutor agent
// (lib/langchain/agent.ts) and the small tool-free helper calls (topic plan, header translation, lettered-
// quiz recovery, code repair) — all server-side (the browser never talks to Ollama directly; see
// lib/lesson/verify.ts). `||` rather than `??` so an empty env var also falls back to the default.
//
// Why it matters (measured): Ollama RELOADS the model whenever a request's num_ctx differs from the loaded
// runner's. The helpers used to send no num_ctx (Ollama's default, 32768 on the dev Mac) while the agent
// sends 12288 — so every helper call between two agent calls cost two full reloads (3.5–4.2s each on an
// M1 Pro, far more on the 8GB-VRAM Linux box). They also defaulted keep_alive to -1 ("keep loaded forever"),
// contradicting the agent's 10-minute idle window — a single helper call pinned the model in memory
// indefinitely. Keep these identical everywhere.
export const OLLAMA_BASE_URL = process.env.OLLAMA_BASE_URL || "http://localhost:11434";

// The model must return structured tool calls through Ollama (qwen2.5-coder, for one, writes them as plain text, so
// they never fire). "Thinking" mode adds minutes per reply on an M1 Pro/32GB, so it is off by default (see
// OLLAMA_THINK in lib/langchain/agent.ts).
export const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "gemma4:12b-it-qat";

// Ollama's own default is to unload a model from memory after 5 minutes of inactivity — reloading it back
// into memory/VRAM on the next request adds a real, noticeable delay on top of generation time, hitting
// exactly the requests this app most wants to be fast: the student's first message after a pause while
// reading/working through a lesson block. `keep_alive` is a SLIDING window, not a one-time deadline: it's
// resent with every request (every ChatOllama instance passes it — there's no separate "set it once"
// call), and each request pushes the idle deadline back out by this same duration. "10m" (vs Ollama's 5m default) means the model only unloads after a full
// 10 minutes with no requests at all — long enough to survive a normal pause reading/working through a
// lesson block, short enough to actually free the memory/VRAM once the student is genuinely done, including
// after the dev server itself is stopped (nothing needs to explicitly unload it — the countdown just stops
// getting reset once no more requests arrive).
// A bare number such as "-1" (never unload) must be sent as a number: Ollama reads a JSON string as a duration with a unit and
// answers every request with "missing unit in duration '-1'" (confirmed live).
function parseKeepAlive(value: string | undefined): string | number {
  if (!value) return "10m";
  return Number.isFinite(Number(value)) ? Number(value) : value;
}
export const OLLAMA_KEEP_ALIVE = parseKeepAlive(process.env.OLLAMA_KEEP_ALIVE?.trim());

// Ollama auto-sizes the context window from available VRAM when `numCtx` isn't set explicitly — on an
// 8GB-VRAM card this comes out to 4096 tokens (confirmed live: "vram-based default context total_vram=8.0
// GiB default_num_ctx=4096"), which is too small for this app's real prompts: a single tool-chaining reply
// (system prompt + per-topic thread history + tool-call/tool-result messages) routinely runs 6000-8000+
// tokens. Ollama silently TRUNCATES the prompt to fit (confirmed live: "truncating input prompt limit=4096
// prompt=7282 keep=4 new=4096"), cutting out most of the middle of the context — not a graceful failure,
// since that's exactly where the system prompt's rules and tool results live. Found as the root cause of a
// real, reproducible repetition-trap bug: with the middle of its own context missing, the model lost track
// of which system-prompt rule it was on mid-"thinking" and looped forever fabricating ever-incrementing
// fake rule numbers ("Wait, Rule 103... Rule 104... Rule 105...") — confirmed the exact phrase it was
// "reciting" doesn't appear anywhere in the real system prompt text, i.e. it wasn't actually re-reading a
// real rule, it was hallucinating from a gap. This got WORSE (not better) after AGENT_RECURSION_LIMIT was
// raised from 25 to 50 — a longer allowed tool-call chain means more accumulated context per reply, so
// truncation (and the resulting confusion loop) now triggers far more often than before that change.
// Raised explicitly to 12288 — roughly 3x the KV cache of the old 4096 default (~4.2 GiB at 32 GPU layers
// vs ~1.4 GiB at 4096), which on top of the ~4 GiB of model weights no longer fits entirely within 8GB
// VRAM — Ollama's own scheduler responds by pushing more layers to CPU to make room, a real latency cost
// (more CPU-offloaded generation, see the Linux/8GB-VRAM docs/DECISIONS.md entry) that's an explicit, deliberate
// tradeoff for extra headroom above the single real 7282-token prompt already observed truncating at 4096
// — silently corrupting the prompt by truncating it out of the middle is a worse failure mode than slower
// generation. Overridable via OLLAMA_NUM_CTX for a machine with more/less VRAM headroom.
// A non-numeric value (a typo in .env.local) must not become NaN and be sent to Ollama: it falls back to the default.
const DEFAULT_NUM_CTX = 12288;
const parsedNumCtx = Number(process.env.OLLAMA_NUM_CTX || DEFAULT_NUM_CTX);
export const OLLAMA_NUM_CTX = Number.isInteger(parsedNumCtx) && parsedNumCtx > 0 ? parsedNumCtx : DEFAULT_NUM_CTX;

// A deterministic, non-thinking model for the mechanical helper tasks. Every call and its output go to the Terminal
// panel's activity log under `label` (e.g. "quiz check"): the student must be able to see EVERY request to the model,
// not only the main tutor's (a code review's background checks were invisible there).
// `format` makes Ollama constrain the output to a JSON schema (structured output): the answer cannot come back malformed.
export function createHelperModel(
  label = "helper",
  options?: { format?: string | Record<string, unknown>; maxTokens?: number }
): ChatOllama {
  const startedAt = new Map<string, number>();
  return new ChatOllama({
    callbacks: [
      {
        handleChatModelStart(_llm, messages, runId) {
          startedAt.set(runId, Date.now());
          const prompt = messages
            .flat()
            .map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)))
            .join("\n");
          logEvent(`🤖 [${label}] request (${prompt.length} chars):\n${prompt.length > 2000 ? prompt.slice(0, 2000) + "\n…" : prompt}`);
        },
        handleLLMEnd(output, runId) {
          const seconds = ((Date.now() - (startedAt.get(runId) ?? Date.now())) / 1000).toFixed(1);
          startedAt.delete(runId);
          const text = output.generations
            .flat()
            .map((g) => g.text)
            .join("\n");
          logEvent(`🤖 [${label}] reply in ${seconds}s:\n${text}`, "success");
        },
        handleLLMError(err, runId) {
          startedAt.delete(runId);
          logEvent(`🤖 [${label}] failed: ${err instanceof Error ? err.message : String(err)}`, "error");
        },
      },
    ],
    baseUrl: OLLAMA_BASE_URL,
    model: OLLAMA_MODEL,
    temperature: 0,
    think: false,
    ...(options?.format ? { format: options.format } : {}),
    keepAlive: OLLAMA_KEEP_ALIVE,
    numCtx: OLLAMA_NUM_CTX,
    // A ceiling for the reply: a generation that runs on (spaces after a JSON field) ends by itself even when the client has gone.
    ...(options?.maxTokens ? { numPredict: options.maxTokens } : {}),
  });
}
