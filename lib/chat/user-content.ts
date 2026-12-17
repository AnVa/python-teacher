import { getUserLanguage, readProgress } from "@/lib/excel";
import {
  describeEditorCode,
  describeFreshRun,
  describeLastRun,
  describeScreen,
  describeTopic,
  docsBackgroundNote,
  languageNote,
  laterTopicsNote,
  wrapContext,
} from "@/lib/langchain/prompts/context";
import { readDocsText } from "@/lib/langchain/tools/web-tools";
import { logEvent } from "@/lib/logging/activity-log";
import { runPythonCode } from "@/lib/python/runner";
import type { ChatRequestBody } from "./types";

type Context = NonNullable<ChatRequestBody["context"]>;
interface ContentContext {
  user: string;
  topicId?: string;
  facet?: string;
  isLessonStep: boolean;
}

// Asked about code that was not run yet: run it now (only code that does not wait for input()), so the model answers from the real
// outcome instead of guessing what the code does.
async function freshRunPart(context: Context): Promise<string | null> {
  const { codeBuffer, isFreeChat, lastRunResult } = context;
  if (!codeBuffer || !isFreeChat || lastRunResult || /\binput\s*\(/.test(codeBuffer)) return null;
  try {
    const run = await runPythonCode(codeBuffer);
    return run.skipped ? null : describeFreshRun(run);
  } catch {
    return null; // best effort: the model still has the code itself
  }
}

// What the student sees and has done, in front of their message.
async function screenContext(context: Context, message: string): Promise<string> {
  const parts: (string | null)[] = [
    context.topicId ? describeTopic(context.topicId) : null,
    context.screenContent ? describeScreen(context.screenContent) : null,
    context.codeBuffer ? describeEditorCode(context.codeBuffer) : null,
    await freshRunPart(context),
    context.lastRunResult ? describeLastRun(context.lastRunResult) : null,
  ];
  const present = parts.filter((p): p is string => !!p);
  return present.length > 0 ? wrapContext(present, message) : message;
}

// Exercise review: tell the model which topics come LATER, so a solution that needs a concept from one of them (e.g. `nonlocal`
// before the Scope topic) names where it will be taught instead of silently introducing it or silently leaving it out. Kept short: the
// same category plus the next few topics.
async function laterTopicsSection(user: string, topicId: string): Promise<string> {
  try {
    const rows = await readProgress(user);
    const current = rows.find((r) => r.id === topicId);
    if (!current) return "";
    const later = rows.filter((r) => r.priority > current.priority && r.status !== "completed").sort((a, b) => a.priority - b.priority);
    const picked = [...later.filter((r) => r.category === current.category), ...later.slice(0, 12)]
      .filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i)
      .slice(0, 20);
    return picked.length > 0 ? laterTopicsNote(picked) : "";
  } catch {
    return ""; // best-effort context only
  }
}

// Auto-inject the topic's own official-docs excerpt for a facet-targeted request. The model itself rarely calls fetch_url on its own
// even when explicitly instructed to (a known, long-documented gap — see the "offline documentation is technically wired up but
// factually unused" entry in docs/DECISIONS.md) — but for a facet request we already know exactly which doc page is relevant.
// Deliberately restricted to the LOCAL offline mirror (readDocsText's `local` flag): a real network fetch's latency is unpredictable.
// Two more limits: (1) officialDocsUrl is a per-TOPIC field — for "Loops" it points at #for-statements, relevant to the "for" facet
// only — so this fires only for the topic's FIRST facet; (2) kept short and framed as background only: this app's pedagogy is "small
// doses, check understanding between pieces" (see buildFacetMessage), and a long excerpt pushed the model toward one long,
// undosed explanation.
async function docsSection(user: string, topicId: string, facet: string | undefined): Promise<string> {
  try {
    const row = (await readProgress(user)).find((r) => r.id === topicId);
    const firstFacet = (row?.facetPlan[0] ?? row?.subtopic.split(",")[0]?.trim()) || undefined;
    if (!facet || facet !== firstFacet || !row?.officialDocsUrl) return "";
    const docs = await readDocsText(row.officialDocsUrl, 500).catch(() => null); // never block the lesson on a docs-fetch failure
    if (!docs?.local) return "";
    logEvent(`POST /api/chat: injected ${docs.text.length} chars of local docs for facet "${facet}" (${row.officialDocsUrl})`);
    return docsBackgroundNote(row.officialDocsUrl, docs.text);
  } catch (err) {
    logEvent(`POST /api/chat: reading the topic for the request failed — ${err instanceof Error ? err.message : String(err)}`, "error");
    return "";
  }
}

// Builds the text actually sent to the model for one /api/chat request: the student's message plus the context the app adds — what is
// on screen / in the editor, the official-docs excerpt for a topic's first facet, and the "you may close this topic" nudge.
export async function buildUserContent(body: ChatRequestBody, ctx: ContentContext): Promise<string> {
  const { user, topicId, facet, isLessonStep } = ctx;
  const { context } = body;
  let content = context ? await screenContext(context, body.message) : body.message;
  if (context?.codeBuffer && topicId && !context.isFreeChat) content += await laterTopicsSection(user, topicId);
  if (isLessonStep && topicId) content += await docsSection(user, topicId, facet);
  // The request texts are English and long; the system prompt's language rule alone lost against them — a lesson "continue" step came
  // back entirely in English for a Russian profile (seen in a test run). The reminder goes last, where the model weighs it most.
  const language = await getUserLanguage(user).catch(() => "English");
  return content + languageNote(language);
}
