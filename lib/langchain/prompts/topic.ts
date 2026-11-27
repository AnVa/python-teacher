// Prompts of the helper calls (small, tool-free model requests). Text only: the calling code stays in its own module.

export function buildTopicTranslationPrompt(language: string, row: { topic: string; subtopic: string }): string {
  return (
    `Translate the following two short Python-lesson labels into ${language}. Keep any Python ` +
    `keyword/identifier/module names (e.g. int, str, def, dict) unchanged — only translate the ` +
    `surrounding natural-language words. Reply with ONLY a JSON object, no other text: ` +
    `{"topic": "...", "subtopic": "..."}\n\n` +
    `topic: ${row.topic}\nsubtopic: ${row.subtopic}`
  );
}

export function buildFacetPlanPrompt(row: { topic: string; level: string }, base: string[]): string {
  return (
    `You are planning how to teach a Python lesson topic one small step at a time. Topic: "${row.topic}" ` +
    `(level: ${row.level}). The curriculum already lists these facets to cover, in order: ` +
    `${base.map((f) => `"${f}"`).join(", ")}.\n\n` +
    "Use this list as the base of your plan. Only ADD a few more steps, splitting one of these facets " +
    "into finer sub-steps, if the topic is broad enough that a single facet would otherwise be too " +
    'much for one teaching step (the clearest case: a big library topic, e.g. a facet like "DataFrame ' +
    'operations" might deserve separate steps for creation, selection, and aggregation). For an ' +
    "ordinary topic, the base list as given is usually already fine — don't invent extra steps just to " +
    "have more of them.\n\n" +
    "Reply with ONLY a JSON array of short step titles, in teaching order, no other text, e.g.:\n" +
    `["${base[0]}", "${base[1] ?? base[0]}"]`
  );
}
