import { isQuizQuestionSpec, type LessonBlock, looksLikeLetteredQuiz, type QuizQuestionSpec } from "@/lib/lesson-blocks";
import { createHelperModel } from "@/lib/ollama/config";
import { buildQuizRecoveryPrompt } from "./prompts/quiz";

// Repairs the "lettered quiz written as plain prose" failure detected by looksLikeLetteredQuiz() in
// lib/lesson-blocks/ (see its own comment) — a real observed case: a reply asking "what type will x
// have?" followed by "A) ... B) ... C) ... D) ..." as ordinary markdown text instead of a ```quiz fence.
// Unlike every other quiz-repair helper in lib/lesson-blocks/, there's no JSON here to recover — the
// model just never structured the question at all, and (unlike verifyQuizCodeAnswers' "what does this code
// print?" case) the correct answer isn't objectively derivable by running code either — it genuinely has to
// be worked out by a model. So this makes a real, separate Ollama call per detected block, the same
// tool-free "mechanical helper task" pattern lib/lesson/topic-i18n.ts already uses for header translation, rather
// than trying to shoehorn recovery into the synchronous, pure parseLessonBlocks().

async function recoverOneLetteredQuiz(markdown: string): Promise<QuizQuestionSpec | null> {
  try {
    const model = createHelperModel("quiz recovery");
    const res = await model.invoke([
      {
        role: "user",
        content: buildQuizRecoveryPrompt(markdown),
      },
    ]);
    const raw = String(res.content).trim();
    const match = raw.match(/\{[\s\S]*\}/);
    const parsed: unknown = JSON.parse(match ? match[0] : raw);
    return isQuizQuestionSpec(parsed) ? parsed : null;
  } catch {
    // Best-effort — recovery failing just leaves the block as unparsed theory text, same as before this
    // module existed, never blocks the lesson on it.
    return null;
  }
}

// Runs recovery attempts one at a time, not in parallel — same reasoning as app/api/prefetch-next/route.ts's
// sequential warm-up: there's one local Ollama process, and a lesson batch rarely has more than one or two
// blocks needing this repair anyway.
export async function recoverLetteredQuizzes(blocks: LessonBlock[]): Promise<{ blocks: LessonBlock[]; recovered: { question: string }[] }> {
  const recovered: { question: string }[] = [];
  const result: LessonBlock[] = [];
  for (const block of blocks) {
    if (block.kind === "theory" && looksLikeLetteredQuiz(block.markdown)) {
      const spec = await recoverOneLetteredQuiz(block.markdown);
      if (spec) {
        recovered.push({ question: spec.question });
        result.push({ kind: "quiz", questions: [spec] });
        continue;
      }
    }
    result.push(block);
  }
  return { blocks: result, recovered };
}
