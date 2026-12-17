// Public API of this module folder — same exports as the former single file.

export { dropTrailingAnswerChatter, stripTrailingMenuParagraph } from "./cleanup";
export { hasNonEnglishCode, OUTPUT_QUESTION_RE, verifyQuizCodeAnswers } from "./code-checks";
export { parseExerciseJson, stripSolutionFromStarter } from "./exercise-spec";
export { normalizeSingleQuotedJsonStrings } from "./json-repair";
export { isLikelyProseLine, normalizeOutputSections, OUTPUT_LABEL_LINE_RE } from "./output";
export { describeLessonBlock, parseLessonBlocks } from "./parse";
export { followFirstStep } from "./preview";
export {
  dropBlankQuizOptions,
  isQuizQuestionSpec,
  looksLikeLetteredQuiz,
  normalizeQuizPayload,
  parseMultipleQuizQuestions,
  questionWithoutCode,
  splitQuestionCode,
  stripCodeLabel,
} from "./quiz-spec";
export type { ExerciseSpec, LessonBlock, QuizCodeRunner, QuizQuestionSpec } from "./types";
