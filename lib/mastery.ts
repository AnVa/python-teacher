// How much counts as having learned a topic. Plain constants with no imports, so both the server (the completion gate) and the
// browser (the quiz) use the same numbers.

// A topic is not a test to be passed without a single slip: a person who got two answers in ten wrong has still learned it. So
// a topic closes when most of its parts are confirmed, not all of them:
//  - MASTERY_SHARE: the share of the topic's parts that must be confirmed (a quiz passed or an exercise accepted).
//  - After enough practice (EXTRA_PRACTICE_ROUNDS attempts beyond the two a part normally takes: its quiz and its exercise) a smaller share is enough, so that a student who
//    works hard but stumbles on one stubborn part is not kept in the topic forever. The score always shows how much was confirmed.
export const MASTERY_SHARE = 0.8;
export const EXTRA_PRACTICE_ROUNDS = 3;
export const MASTERY_SHARE_AFTER_PRACTICE = 0.5;
// A quiz counts for its part when MORE than this share of its questions is answered correctly (more than half: with two
// questions both must be right, with three two, with ten six).
export const QUIZ_PASS_SHARE = 0.5;

// Two attempts per part are normal (its quiz and its exercise); EXTRA_PRACTICE_ROUNDS beyond that is real extra practice. After
// that the teacher no longer sends the student back to a part (lib/langchain/topic-assessment.ts): the share above decides.
export function practiceExhausted(attempts: number, parts: number): boolean {
  return attempts >= parts * 2 + EXTRA_PRACTICE_ROUNDS;
}

// Scores of 1 to 10 for the work done on one part of a topic. The score is computed by the app from facts; the model only marks which
// requirements of the task a solution meets (a "gut feeling" 1-10 from the model rated a solution that met 3 of 4 requirements a 4).
//  - An exercise: the share of the task's requirements that are met, rounded to a score; a program that does not run is 1; a
//    solution without a construct the task names is at most 3. It counts for the part from EXERCISE_PASS_SCORE (3 of 4 requirements
//    pass, 2 of 3 do not).
//  - A quiz: the share of right answers, as a score.
export const EXERCISE_PASS_SCORE = 8;
export const MISSING_CONSTRUCT_CAP = 3;

export function exerciseScore(input: { ran: boolean; met: number; total: number; missingConstruct: boolean }): number {
  if (!input.ran) return 1;
  const share = input.total > 0 ? input.met / input.total : 0;
  const score = Math.max(1, Math.round(share * 10));
  return input.missingConstruct ? Math.min(score, MISSING_CONSTRUCT_CAP) : score;
}

export function quizScore(correct: number, total: number): number {
  return total > 0 ? Math.max(1, Math.round((correct / total) * 10)) : 1;
}
