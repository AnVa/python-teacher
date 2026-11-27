// The wording that frames what the model sees in one request: the screen, the student's code, run results and the
// system notes. user-content.ts decides WHAT to include (it reads the data); the text of each piece lives here.

export function describeEditorCode(code: string): string {
  return `The student's CURRENT editor code (exactly what they wrote — answer about THIS code, keep its function and variable names, never invent a different program; before saying what is wrong, trace it on the actual calls step by step — check operator precedence and what each comparison really evaluates to — and never call something an error without having checked it):\n\`\`\`python\n${code}\n\`\`\``;
}

export function describeFreshRun(run: { exitCode: number | null; stdout: string; stderr: string }): string {
  return `Result of running exactly this code just now: exit_code=${run.exitCode}\nstdout: ${run.stdout.trim() || "(nothing printed — the code prints nothing itself)"}\nstderr: ${run.stderr.trim()}`;
}

export function describeLastRun(r: { exitCode: number | null; stdout: string; stderr: string }): string {
  return `Result of the last run: exit_code=${r.exitCode}\nstdout: ${r.stdout}\nstderr: ${r.stderr}`;
}

export function describeScreen(screenContent: string): string {
  return `What the student is currently looking at on screen:\n${screenContent}`;
}

export function describeTopic(topicId: string): string {
  return `Current topic: ${topicId}`;
}

export function wrapContext(parts: string[], message: string): string {
  return `[What the student currently sees]\n${parts.join("\n\n")}\n\n[Student's message]\n${message}`;
}

export function laterTopicsNote(picked: { topic: string; subtopic: string }[]): string {
  return (
    `\n\n[Topics the student has NOT studied yet (taught later)]\n` +
    picked.map((r) => `- ${r.topic}: ${r.subtopic.slice(0, 80)}`).join("\n") +
    `\n[If a tip or an improved solution uses a concept that belongs to one of the topics above (e.g. nonlocal, closures), name that topic: ` +
    `the topic name exactly as listed before the colon. Only for a concept that really is in that list.]`
  );
}

export function docsBackgroundNote(url: string, text: string): string {
  return (
    `\n\n[Background reference only, from the official docs (${url}) — do NOT ` +
    `summarize or paste this wholesale; keep explaining in small steps with comprehension ` +
    `checks between them exactly as you normally would, just let this ground your facts per rule 2]` +
    `\n${text}`
  );
}

export function languageNote(language: string): string {
  return `\n\n[Write everything the student sees in ${language}; code stays English.]`;
}
