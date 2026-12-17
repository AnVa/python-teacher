import type { LessonBlock, QuizCodeRunner } from "@/lib/lesson-blocks";
import { logEvent } from "@/lib/logging/activity-log";
import { createHelperModel } from "@/lib/ollama/config";
import { buildConceptPrompt, buildDemonstratesPrompt, buildReplacementExamplePrompt, buildSameConceptPrompt } from "./prompts/examples";

// The model sometimes writes an explanation of one concept next to a code example of another (seen live: a section
// about keyword arguments with an example of default values). A beginner can't tell which is right. For every theory
// section with exactly one code example, a separate helper call checks whether the example demonstrates what the text
// explains; if not, it writes a replacement, and the replacement must RUN before it is accepted. A section that fails
// any step is left exactly as it was.
const FENCE = /```(python|py)\n([\s\S]*?)```/;

async function ask(prompt: string): Promise<string> {
  const res = await createHelperModel("example vs text").invoke([{ role: "user", content: prompt }]);
  return String(res.content).trim();
}

// Asking one question about text AND code at once failed (the model just echoed the heading as "what the code
// demonstrates"). So the two concepts are named by separate calls, each of which sees only its own half, and only then
// compared.
// The function the lesson text is about: the name most often written in backticks as a call (`zip()`), at least twice. When the
// example never calls it, the example cannot be about the text: a deterministic check that does not depend on the helper's opinion
// (seen live: a lesson on zip() whose example was list concatenation).
function subjectOf(prose: string): string | null {
  const counts = new Map<string, number>();
  for (const m of prose.matchAll(/`([A-Za-z_][\w.]*)\(\)`/g)) {
    const name = m[1].split(".").pop() as string;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const top = [...counts.entries()].sort((x, y) => y[1] - x[1])[0];
  return top && top[1] >= 2 ? top[0] : null;
}

const usesName = (code: string, name: string) => new RegExp(`\\b${name}\\b`).test(code);
const stripFence = (text: string) =>
  text
    .replace(/^```(?:python)?\n?/, "")
    .replace(/```\s*$/, "")
    .trim();

async function review(prose: string, code: string, language: string, keepNames: string[]): Promise<string | null> {
  try {
    const explained = await ask(buildConceptPrompt(prose));
    const subject = subjectOf(prose);
    // The subject of the text is missing from the example: a mismatch for certain, no need to ask whether the concepts agree.
    let matches = false;
    if (!(subject && !usesName(code, subject))) {
      const demonstrated = await ask(buildDemonstratesPrompt(code));
      matches = /^yes/i.test(await ask(buildSameConceptPrompt(explained, demonstrated)));
    }
    if (matches) return null;
    let feedback = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const cleaned = stripFence(await ask(buildReplacementExamplePrompt(explained, language, keepNames, subject ?? undefined, feedback)));
      if (!cleaned) continue;
      if (cleaned === code.trim()) {
        feedback = " Your previous example was identical to the example that is being replaced: write a different one.";
        continue;
      }
      if (subject && !usesName(cleaned, subject)) {
        feedback = ` Your previous example did not call ${subject}(): it MUST.`;
        continue;
      }
      return cleaned;
    }
    return null;
  } catch {
    return null;
  }
}

export async function alignExamplesWithText(
  blocks: LessonBlock[],
  language: string,
  runCode: QuizCodeRunner
): Promise<{ blocks: LessonBlock[]; fixed: number }> {
  let fixed = 0;
  const out: LessonBlock[] = [];
  for (const block of blocks) {
    if (block.kind !== "theory" || (block.markdown.match(/```(python|py)\n/g) ?? []).length !== 1) {
      out.push(block);
      continue;
    }
    const m = block.markdown.match(FENCE);
    const prose = block.markdown.replace(FENCE, "").trim();
    if (!m || prose.length < 120) {
      out.push(block);
      continue;
    }
    // Names the prose talks about (`age`, `count`...) that come from the original code: a replacement must keep them,
    // otherwise the text around the example describes variables the new code doesn't have (seen live).
    const uses = (code: string, name: string) => new RegExp(`\\b${name}\\b`).test(code);
    const keepNames = [...new Set([...prose.matchAll(/`([A-Za-z_]\w*)`/g)].map((x) => x[1]))].filter((n) => uses(m[2], n));
    const replacement = await review(prose, m[2], language, keepNames);
    if (replacement) {
      // A replacement much smaller than the original loses what the original showed (variants, edge cases, the
      // error case) — then the original stays: a slightly broad example beats a thin one.
      const codeLines = (code: string) => code.split("\n").filter((l) => l.trim() && !l.trim().startsWith("#")).length;
      if (codeLines(replacement) < codeLines(m[2]) * 0.6 || keepNames.some((n) => !uses(replacement, n))) {
        out.push(block);
        continue;
      }
      const result = await runCode(replacement, "consistency check: replacement example").catch(() => null);
      if (result && result.exitCode === 0 && !result.timedOut) {
        out.push({ ...block, markdown: block.markdown.replace(FENCE, "```python\n" + replacement + "\n```") });
        fixed++;
        logEvent(
          `consistency: replaced an example that didn't match its explanation ("${prose.slice(0, 60).replace(/\s+/g, " ")}…")`,
          "success"
        );
        continue;
      }
    }
    out.push(block);
  }
  return { blocks: out, fixed };
}
