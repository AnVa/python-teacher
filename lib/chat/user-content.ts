import { logEvent } from "@/lib/activity-log";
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
import { runPythonCode } from "@/lib/python-runner";
import type { ChatRequestBody } from "./types";

// Builds the text actually sent to the model for one /api/chat request: the student's message plus the context
// the app adds — what is on screen / in the editor, the official-docs excerpt for a topic's first facet, and the
// "you may close this topic" nudge. Extracted from the route handler unchanged.
export async function buildUserContent(
  body: ChatRequestBody,
  ctx: { user: string; topicId?: string; facet?: string; isLessonStep: boolean }
): Promise<string> {
  const { user, topicId, facet, isLessonStep } = ctx;
  let userContent = body.message;
  if (body.context) {
    const ctxParts: string[] = [];
    if (body.context.topicId) ctxParts.push(describeTopic(body.context.topicId));
    if (body.context.screenContent) ctxParts.push(describeScreen(body.context.screenContent));
    if (body.context.codeBuffer) ctxParts.push(describeEditorCode(body.context.codeBuffer));
    // Asked about code that was not run yet: run it now (only code that does not wait for input()), so the model
    // answers from the real outcome instead of guessing what the code does.
    if (
      body.context.codeBuffer &&
      body.context.isFreeChat &&
      !body.context.lastRunResult &&
      !/\binput\s*\(/.test(body.context.codeBuffer)
    ) {
      try {
        const run = await runPythonCode(body.context.codeBuffer);
        if (!run.skipped) ctxParts.push(describeFreshRun(run));
      } catch {
        // best effort: the model still has the code itself
      }
    }
    if (body.context.lastRunResult) {
      ctxParts.push(describeLastRun(body.context.lastRunResult));
    }
    if (ctxParts.length > 0) {
      userContent = wrapContext(ctxParts, body.message);
    }
  }

  // Exercise review: tell the model which topics come LATER, so a solution that needs a concept from one of
  // them (e.g. `nonlocal` before the Scope topic) names where it will be taught instead of silently
  // introducing it or silently leaving it out. Kept short: the same category plus the next few topics.
  if (body.context?.codeBuffer && topicId && !body.context.isFreeChat) {
    try {
      const rows = await readProgress(user);
      const current = rows.find((r) => r.id === topicId);
      if (current) {
        const later = rows.filter((r) => r.priority > current.priority && r.status !== "completed").sort((a, b) => a.priority - b.priority);
        const picked = [...later.filter((r) => r.category === current.category), ...later.slice(0, 12)]
          .filter((r, i, all) => all.findIndex((x) => x.id === r.id) === i)
          .slice(0, 20);
        if (picked.length > 0) {
          userContent += laterTopicsNote(picked);
        }
      }
    } catch {
      // best-effort context only
    }
  }

  if (isLessonStep && topicId) {
    try {
      const rows = await readProgress(user);
      const row = rows.find((r) => r.id === topicId);

      // Auto-inject the topic's own official-docs excerpt for a facet-targeted request. The model itself
      // rarely calls fetch_url on its own even when explicitly instructed to (a known, long-documented
      // gap — see the "offline documentation is technically wired up but factually unused" entry in
      // docs/DECISIONS.md) — but for a facet request we already know exactly which doc page/section is relevant
      // (officialDocsUrl), nothing to search for. Deliberately
      // restricted to the LOCAL offline mirror (readDocsText's `local` flag): a real network fetch's
      // latency is unpredictable, and this would otherwise silently add it to every single facet request
      // instead of only the rare case where the model decides to ask for it itself.
      // Two deliberate limits, both found from a real concern raised while testing this: (1) officialDocsUrl
      // is a per-TOPIC field, not per-facet — for "Loops" it points at #for-statements specifically, which
      // is only actually relevant to the "for" facet, not "while"/"break"/"continue"/"else on loops" — so
      // this only fires for the topic's FIRST facet (the one its own docsUrl is most likely about), not
      // every facet of the topic. (2) kept short and explicitly framed as background-only, not something to
      // dump wholesale — this app's whole pedagogy is "small doses, check understanding between pieces"
      // (see buildFacetMessage/rule 1), and a 1000+ char doc excerpt in the context risked pushing the model
      // toward one long, undosed explanation instead.
      const firstFacet = (row?.facetPlan[0] ?? row?.subtopic.split(",")[0]?.trim()) || undefined;
      if (facet && facet === firstFacet && row?.officialDocsUrl) {
        try {
          const docs = await readDocsText(row.officialDocsUrl, 500);
          if (docs?.local) {
            userContent += docsBackgroundNote(row.officialDocsUrl, docs.text);
            logEvent(`POST /api/chat: injected ${docs.text.length} chars of local docs for facet "${facet}" (${row.officialDocsUrl})`);
          }
        } catch {
          // Best-effort only — never block the lesson on a docs-fetch failure.
        }
      }
    } catch (err) {
      logEvent(`POST /api/chat: reading the topic for the request failed — ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }

  // The request texts are English and long; the system prompt's language rule alone lost against them — a lesson
  // "continue" step came back entirely in English for a Russian profile (seen in a test run). The reminder goes last,
  // where the model weighs it most.
  const language = await getUserLanguage(user).catch(() => "English");
  userContent += languageNote(language);
  return userContent;
}
