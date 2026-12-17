import { normalizeQuizPayload, parseExerciseJson, type QuizQuestionSpec } from "@/lib/lesson-blocks";
import { logEvent } from "@/lib/logging/activity-log";
import { createHelperModel } from "@/lib/ollama/config";
import { isValidPythonSyntax } from "@/lib/python/syntax";
import { buildMissingExercisePrompt, buildPreparedInputPrompt } from "./prompts/exercise";
import { buildMissingQuizPrompt } from "./prompts/quiz";
import { codeRevealsAnswer } from "./quiz-leak";

// Coding exercises are a mandatory part of every facet (writing code is how programming is learned), but the
// model sometimes ends a facet without one despite the instruction. This makes it a guarantee instead of a hope:
// when a facet reply has no ```exercise block, one is generated from the reply itself by a separate, tool-free
// helper call and appended. Returns the fenced block, or null if two attempts don't produce a valid exercise.
export async function generateMissingExercise(lessonText: string, requestMessage: string, language: string): Promise<string | null> {
  const prompt = buildMissingExercisePrompt(lessonText, requestMessage, language);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await createHelperModel("missing exercise").invoke([{ role: "user", content: prompt }]);
      const raw = String(res.content)
        .trim()
        .replace(/^```(?:json|exercise)?\s*/i, "")
        .replace(/```\s*$/, "")
        .trim();
      const spec = parseExerciseJson(raw);
      if (spec?.instructions.trim()) {
        return "```exercise\n" + JSON.stringify({ instructions: spec.instructions, starterCode: spec.starterCode ?? "" }) + "\n```";
      }
    } catch {
      // try again once; a failure is reported by the caller
    }
  }
  return null;
}

// An exercise that says "the variable X is already defined in the editor" while its starterCode defines nothing
// (seen live: "data is already set", starter = one comment) leaves the student with a NameError. When the
// instructions claim prepared input, a helper call writes just those definition lines, which go into the starter
// above the hint comments. Returns null when nothing is claimed, nothing valid comes back, or the call fails.
const PREPARED_INPUT_RE =
  /(already|уже|ya\b)[^.\n]{0,40}(defined|given|provided|set up|set\b|задан|определен|определён|предоставлен|дан[аоы]?\b|definid|dad[oa]|proporcionad)/i;

export async function prepareExerciseInput(instructions: string, starterCode: string): Promise<string | null> {
  if (!PREPARED_INPUT_RE.test(instructions)) return null;
  try {
    const res = await createHelperModel("prepared data").invoke([
      {
        role: "user",
        content: buildPreparedInputPrompt(instructions, starterCode),
      },
    ]);
    const lines = String(res.content)
      .trim()
      .replace(/^```(?:python)?\n?/, "")
      .replace(/```\s*$/, "")
      .trim();
    if (!lines || /^ok\b/i.test(lines) || !(await isValidPythonSyntax(lines))) return null;
    return `${lines}\n\n${starterCode.trimStart()}`;
  } catch {
    return null;
  }
}

// Same guarantee for the quiz: every facet checks the theory with a quiz before the exercise, but the model sometimes
// skips it (seen repeatedly in test runs). Generated from the reply itself; returns ```quiz blocks or null.
export async function generateQuizQuestions(lessonText: string, language: string): Promise<QuizQuestionSpec[] | null> {
  const prompt = buildMissingQuizPrompt(lessonText, language);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await createHelperModel("missing quiz").invoke([{ role: "user", content: prompt }]);
      const raw = String(res.content)
        .trim()
        .replace(/^```(?:json|quiz)?\s*/i, "")
        .replace(/```\s*$/, "")
        .trim();
      // A question whose code gives the answer away is no question (see quiz-leak.ts).
      const questions = normalizeQuizPayload(JSON.parse(raw))?.filter((q) => !codeRevealsAnswer(q));
      if (questions && questions.length > 0) return questions;
      // Shown in the terminal so a failed generation can be diagnosed (bad JSON vs. rejected questions).
      logEvent(`missing quiz: attempt ${attempt + 1} gave no valid questions — ${raw.slice(0, 200)}`, "error");
    } catch (err) {
      logEvent(`missing quiz: attempt ${attempt + 1} failed — ${err instanceof Error ? err.message : String(err)}`, "error");
    }
  }
  return null;
}

export async function generateMissingQuiz(lessonText: string, language: string): Promise<string | null> {
  const questions = await generateQuizQuestions(lessonText, language);
  return questions ? questions.map((q) => "```quiz\n" + JSON.stringify(q) + "\n```").join("\n\n") : null;
}
