import { MemorySaver } from "@langchain/langgraph";
import { ChatOllama } from "@langchain/ollama";
import { createAgent } from "langchain";
import { getUserLanguage } from "@/lib/excel";
import { OLLAMA_BASE_URL, OLLAMA_KEEP_ALIVE, OLLAMA_MODEL, OLLAMA_NUM_CTX } from "@/lib/ollama/config";
import { shared } from "../utils/shared-state";
import { buildSystemPrompt } from "./prompts/system";
import { exerciseTool, quizTool } from "./tools/lesson-block-tools";
import { runPythonTool } from "./tools/run-python-tool";
import { fetchUrlTool, webSearchTool } from "./tools/web-tools";

// Connection settings (and why they have these values) live in lib/ollama/config.ts, shared with the helper
// calls; re-exported for existing importers.
export { OLLAMA_BASE_URL, OLLAMA_KEEP_ALIVE, OLLAMA_MODEL, OLLAMA_NUM_CTX };

// qwen3's "thinking" mode added several minutes per reply on an M1 Pro/32GB with qwen3:14b — off by default;
// opt in with OLLAMA_THINK=true (see docs/DECISIONS.md for the qwen3.5:9b experience with it on).
const OLLAMA_THINK = process.env.OLLAMA_THINK === "true";

// LangGraph's own default recursion limit (DEFAULT_RECURSION_LIMIT, @langchain/langgraph/dist/pregel/
// utils/config.js) is 25 "supersteps" (roughly: one model call + the tool call(s) it triggers). A real,
// recurring failure mode confirmed in production logs: a reply involving several tool calls (e.g.
// a web search, then run_python to verify a code example, then more reasoning before finally
// writing the theory/quiz text) hits that ceiling mid-chain and the graph stops BEFORE the model ever
// produces its actual final text — the student sees "POST /api/chat ← 200 ... but the model returned an
// EMPTY reply", which surfaces client-side as a stuck/erroring step that needs a manual retry (exactly the
// "the tutor is preparing the material" experience being complained about, on top of ordinary generation
// latency). This isn't specific to OLLAMA_THINK — thinking happens inside a single model call and doesn't
// by itself add graph steps — but a model that reasons/tool-calls more per reply is more likely to run into
// a low ceiling regardless. Passed as `recursionLimit` in the `.stream()` config in both
// app/api/chat/route.ts and app/api/prefetch-next/route.ts. Generous rather than exact, since the real cost
// of raising it is just "a stuck/confused agent loops longer before eventually giving up" — for a local,
// single-user tool that's a strictly better failure mode than "silently returns nothing after ~25 steps".
export const AGENT_RECURSION_LIMIT = 50;

const checkpointer = shared("agent-memory", () => new MemorySaver());

// Forgets the history of one conversation thread. A lesson step is a self-contained request (it names the facet, the facets
// taught earlier and the ones that come later), so its thread needs no past: left in place, a facet that is requested again
// (a reply discarded as cut off, a page reloaded mid-generation) would show the model its own earlier answers to the same
// request, which pulls the new answer towards a repeat, and the context would grow with every retry.
// The threads the server has used, oldest first. MemorySaver never frees a thread by itself, and a review or a suggestion gets a new
// one each time, so the server's memory grew for as long as it ran. Past MAX_THREADS the oldest are forgotten: a thread older than
// the last few dozen requests is no longer part of any conversation in progress (every request restates what it needs).
const recentThreads = shared("agent-threads", () => new Set<string>());
const MAX_THREADS = 40;

export async function rememberThread(threadId: string): Promise<void> {
  recentThreads.delete(threadId);
  recentThreads.add(threadId);
  while (recentThreads.size > MAX_THREADS) {
    const oldest = recentThreads.values().next().value as string;
    recentThreads.delete(oldest);
    await resetThread(oldest);
  }
}

export async function resetThread(threadId: string): Promise<void> {
  try {
    await checkpointer.deleteThread(threadId);
  } catch {
    // nothing to forget
  }
}

// The "continue" step after the plan keeps its history (it helps not to repeat a question), but the history must not outgrow the
// context window: past `maxMessages` messages the thread is forgotten, which is safe because every such request restates the plan
// and the parts still open.
export async function capThread(threadId: string, maxMessages: number): Promise<void> {
  try {
    const tuple = await checkpointer.getTuple({ configurable: { thread_id: threadId } });
    const messages = (tuple?.checkpoint?.channel_values as { messages?: unknown[] } | undefined)?.messages;
    if (Array.isArray(messages) && messages.length > maxMessages) await checkpointer.deleteThread(threadId);
  } catch {
    // nothing to cap
  }
}

export async function createTutorAgent(userSlug: string, options?: { freeChatMode?: boolean; onlyTools?: string[]; think?: boolean }) {
  const language = await getUserLanguage(userSlug);

  const model = new ChatOllama({
    baseUrl: OLLAMA_BASE_URL,
    model: OLLAMA_MODEL,
    temperature: 0.4,
    // Per-call override on top of the global OLLAMA_THINK default — used to force thinking OFF for
    // ExerciseBlock's mechanical, non-teaching requests specifically (see the disableThinking context flag
    // in app/api/chat/route.ts: the code-review request and "suggest a ready solution"): reviewing already-
    // executed code against fixed rules, or writing one known solution, doesn't benefit from extended
    // reasoning the way generating a full topic explanation might, and thinking mode has a demonstrated
    // real cost (see the "tried enabling OLLAMA_THINK" entries in docs/DECISIONS.md — a 23.5-minute generation
    // outlier, repeated empty replies) that's not worth paying for either of these narrower tasks.
    think: options?.think ?? OLLAMA_THINK,
    keepAlive: OLLAMA_KEEP_ALIVE,
    numCtx: OLLAMA_NUM_CTX,
  });

  const freeChatMode = options?.freeChatMode ?? false;
  // The model has no tools that change anything: progress, the session log and the curriculum are handled by the app (see
  // lib/excel/progress/update.ts, lib/chat/review-outcome.ts). What is left only reads, runs code or inserts a block.
  // That removed a whole class of errors for good: calls written as text, invented topic ids, a topic declared completed that
  // the gate had refused, and a duplicate topic created by add_topic during a background warm-up.
  const allTools = [runPythonTool, quizTool, exerciseTool, webSearchTool, fetchUrlTool];
  let tools = allTools;
  // A lesson step, a review and a "continue" step are single generations: everything they need is in the message, examples
  // are verified server-side afterwards (lib/lesson/verify.ts). Every tool round-trip costs a re-read of the prompt plus a
  // short generation (~7s each on an M1 Pro, measured) — and the model habitually calls run_python first. Even the quiz/exercise fallback tools are dropped: when
  // bound, the model calls them instead of writing fences (6 extra steps in a measured run).
  const onlyTools = options?.onlyTools;
  if (onlyTools) tools = tools.filter((tool) => onlyTools.includes(tool.name));

  return createAgent({
    model,
    tools,
    // No tools at all (a lesson step, a suggested solution): the shorter prompt without tool and progress rules.
    systemPrompt: buildSystemPrompt(language, freeChatMode, options?.onlyTools?.length === 0),
    checkpointer,
  });
}
