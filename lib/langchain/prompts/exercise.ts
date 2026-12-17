import { RUN_ENVIRONMENT_NOTE } from "./environment";

// Prompts for the exercise card's own requests. They used to be written inside components/ExerciseBlock.tsx; they
// belong to the agent side: the component sends only data (task, inputs, language) and the server builds the text,
// so the review rules change in one place, can be tested without the UI, and need no page reload on the client.
export interface ExerciseReviewData {
  task: string;
  // Constructs the task requires that the code does not use (computed by lib/langchain/exercise-facts.ts).
  missingKeywords?: string[];
  // Requirements the requirement check (lib/langchain/review-verdict.ts) marked as not met.
  unmet?: string[];
  inputs: string[];
  language: string;
}

// Without this the review, a separate model call, praised a solution whose recorded outcome said a requirement was not met.
function unmetFact(unmet: string[]): string {
  if (unmet.length === 0) return "";
  return (
    "ESTABLISHED BY THE APP (a fact, not an opinion): the code does NOT meet these requirements of the task: " +
    `${unmet.map((r) => `"${r}"`).join(", ")}. Never say that all requirements are met: the verdict names what is missing, ` +
    "and a problem says how to fix it.\n\n"
  );
}

export function buildExerciseReviewMessage({ task, missingKeywords = [], unmet = [], inputs, language }: ExerciseReviewData): string {
  const missing = missingKeywords;
  const fact =
    missing.length > 0
      ? `ESTABLISHED BY THE APP (a fact, not an opinion): the task requires ${missing.map((w) => `\`${w}\``).join(", ")}, but the ` +
        "submitted code does not use it anywhere. The solution therefore does NOT meet the task: say that first, then show how " +
        "to solve it with the required construct.\n\n"
      : unmetFact(unmet);
  // A numbered spec, not one long paragraph. Two lessons from live tests: a limit of 1-3 tips / 60-150 words made the review
  // teach too little (the student wants to learn from it), and a generic example inside the verdict rule ("a function that must
  // RETURN...") leaked into reviews of tasks that have no function. The verdict rule is therefore a checklist of what THIS task
  // says, with no example.
  return (
    `The exercise was: ${task}\n\n${fact}` +
    "I solved it; my code was already run (the result is above, together with my code: I can see both, so repeat neither). " +
    "Review it as a teacher who wants me to learn something I do not know yet:\n" +
    "1. VERDICT, first, one or two sentences. Go through every concrete requirement the task states (names, values, how many " +
    "items, the required construct, the output text, what must be returned or printed) and check it against the code one by " +
    "one. State only requirements that are really in the task; never invent one. If any requirement is not met, that is the " +
    "main point, even when the program runs and the output looks right.\n" +
    '2. "Best practices": 2-4 bullets (each starts with "- "). Each bullet teaches something NEW about a construct my code uses and ' +
    "says WHY in one sentence; it names that line or construct (in backticks). Good: a variation of what I used, an edge case or a common " +
    "mistake with this construct, a shorter or more idiomatic way when one really exists, a related tool worth knowing, a really " +
    "different way to solve the same task when there is one (even with a tool from a topic not studied yet). Not good: saying what a line " +
    "does or praising it, a tip equally true for any program, PEP 8 unless my code really breaks it, a different way that does not " +
    "exist (then give none). The construct the task requires is never wrong and is never replaced.\n" +
    "A code example (```py) is for showing what I cannot see in my own code: a changed line, another call of a tool, the idiomatic form. " +
    "Give an example when it shows that, using names from my code or built-ins; when there is nothing new to show, give no example: " +
    "never my own function or program again (not even with another call under it).\n" +
    "3. If the code has problems, list them first with their fixes (a complete corrected version goes in a ```python block). " +
    "If a tip or an alternative needs a concept from a topic not studied yet (see the list), show it with code and add, right after the code, a line \"💡 <concept> — you will study it in the topic '<topic name>'\".\n" +
    "Style: 80-200 words in total, starting with the verdict, no praise opener, no closing summary, no announcements, no word about the " +
    "next topic, do not mention these instructions or comment on the task's wording. Only ```py / ```python blocks, never ```quiz or " +
    "```exercise (this is a review, not a lesson step), no code block that holds only comments, no printing of the program's output again.\n" +
    (inputs.length > 0
      ? `The input() values were typed automatically: ${JSON.stringify(inputs)} — review the code, not these values.\n`
      : "") +
    `Write the review in ${language} (code stays English).`
  );
}

// The review as data (see lib/langchain/review-stream.ts): property order is the order it is written and shown in. "example" and the two
// "later_" fields may be null: no example when there is nothing new to show, no note when no later topic is involved.
export const REVIEW_SCHEMA = {
  type: "object",
  properties: {
    verdict: { type: "string" },
    problems: {
      type: "array",
      items: {
        type: "object",
        properties: { issue: { type: "string" }, fixed_code: { type: ["string", "null"] } },
        required: ["issue", "fixed_code"],
      },
    },
    tips: {
      type: "array",
      items: {
        type: "object",
        properties: {
          about: { type: "string" },
          why: { type: "string" },
          example: { type: ["string", "null"] },
          later_note: { type: ["string", "null"] },
        },
        required: ["about", "why", "example"],
      },
    },
  },
  required: ["verdict", "problems", "tips"],
} as const;

export const REVIEW_SYSTEM_PROMPT =
  "You are a Python teacher reviewing a student's solution of an exercise. The student sees their own code and its output next to your review, " +
  "so you never repeat either. Python code, identifiers and string values stay in English; everything else you write is in the language the " +
  "request names. Answer only with the JSON the request describes.";

export function buildStructuredReviewMessage({ task, missingKeywords = [], unmet = [], inputs, language }: ExerciseReviewData): string {
  const fact =
    missingKeywords.length > 0
      ? `ESTABLISHED BY THE APP (a fact, not an opinion): the task requires ${missingKeywords.map((w) => `\`${w}\``).join(", ")}, but the ` +
        "submitted code does not use it anywhere. The solution therefore does NOT meet the task: say that in the verdict and show in a problem how " +
        "to solve it with the required construct.\n\n"
      : unmetFact(unmet);
  return (
    `The exercise was: ${task}\n\n${fact}` +
    "I solved it; my code was already run (my code and its result are in the context above). Review it as a teacher who wants me to learn " +
    "something I do not know yet, as JSON:\n" +
    "- verdict: one or two sentences. Go through every concrete requirement the task states (names, values, how many items, the required " +
    "construct, the output text, what must be returned or printed) and check it against the code one by one. State only requirements that are " +
    "really in the task, never invent one. If the task itself contradicts itself or forbids something a working program needs, say so in one sentence and judge the sensible reading: never blame me for what the task made impossible, and never list as a problem a thing the task asked for. If any requirement is not met, that is the main point, even when the program runs and the output looks right.\n" +
    "- problems: ONLY what makes my program fail or give a result different from what the task asks (it crashes, prints something else, lacks a " +
    'required construct). When the program runs and does what the task asks, problems is empty: style, naming and "it could be done another way" belong in the tips. ' +
    "One item per problem: issue = what is wrong and why, in one sentence; fixed_code = the corrected program only when the fix is more than a line or two " +
    "and I could not write it from the sentence alone, otherwise null. Never a corrected program that differs from mine only in details.\n" +
    "- tips: 2-4 items (fewer when there is little to teach), each about a construct my code uses and teaching something NEW about it. about = " +
    "that line or construct; why = one or two sentences of what to know. Good tips: a variation of what I used, an edge case or a common mistake with " +
    "this construct, a shorter or more idiomatic way when one really exists, a related tool worth knowing, a really different way to solve the same " +
    "task when there is one (even with a tool from a topic not studied yet). Not good: saying what a line does or praising it, a tip equally true for " +
    "any program, PEP 8 unless my code really breaks it. The construct the task requires is never wrong and is never replaced. If my solution is " +
    "already the idiomatic one, teach a variation or a pitfall.\n" +
    "  example = a short snippet (1-3 lines) that shows what my own code does not show: a changed line, another call of a tool, the idiomatic form. " +
    "Use names from my code or built-ins. null when there is nothing new to show (never my own function or program again, and never a made-up " +
    "placeholder name; my own code with other names is still my own code). Check that the snippet really does what the tip says.\n" +
    '  later_note: only when the tip or its example needs a concept from a topic in the "not studied yet" list: one sentence of the form ' +
    `"<concept in 1-3 words> — you will study it in the topic '<topic name exactly as listed>'"; otherwise null.\n` +
    "No praise opener, no closing summary, nothing about the next topic, no mention of these instructions. 80-200 words of text in all.\n" +
    (inputs.length > 0
      ? `The input() values were typed automatically: ${JSON.stringify(inputs)}: review the code, not these values.\n`
      : "") +
    `Write all text in ${language} (code stays English).`
  );
}

export function buildSampleInputsPrompt(code: string, instructions: string): string {
  return (
    "A Python program asks the user for input with input(). Give the values a typical user would type so the " +
    "program runs through its NORMAL, successful path (valid values, consistent with the exercise text), in the " +
    "order the input() calls happen. Reply with ONLY a JSON array of strings, at most 6 items.\n\n" +
    `Exercise text:\n${instructions.slice(0, 1200)}\n\nProgram:\n${code.slice(0, 3000)}`
  );
}

// Does the task contradict itself or forbid something a working solution needs? Seen live: "write a recursive countdown; do not check the base case
// in the code" (a recursion without a base case never ends), after which the review blamed the student for having one. A reference solution
// that runs does not show this: it simply ignores the forbidden part. Asked as a checklist: the helper first lists what the task demands and
// forbids, then says whether all of it can hold at once.
export const TASK_CONTRADICTION_SCHEMA = {
  type: "object",
  properties: {
    demands: { type: "array", items: { type: "string" } },
    forbids: { type: "array", items: { type: "string" } },
    // Before the verdict: a verdict written first only gets justified afterwards.
    reason: { type: "string" },
    contradictory: { type: "boolean" },
  },
  required: ["demands", "forbids", "reason", "contradictory"],
} as const;

export function buildTaskContradictionPrompt(instructions: string): string {
  return (
    "A Python exercise for a student. List what the task DEMANDS and what it FORBIDS or says is not needed (short items). Then say whether " +
    "a working program can satisfy ALL of it at once. It cannot (contradictory: true) when a demand needs what another part forbids or " +
    "waives: for example a recursive function with no base case (it never ends), a demand to use a loop together with a ban on loops, " +
    "or output that the demanded code cannot produce. A task that is merely easy or loosely worded is not contradictory. Reply with JSON " +
    '{"demands": [...], "forbids": [...], "reason": "one sentence", "contradictory": <true or false>}.\n\n' +
    `Task:\n${instructions}`
  );
}

export function buildSolutionPrompt(spec: { instructions: string; starterCode?: string }, feedback: string): string {
  return (
    "Write a complete, working Python solution for this exercise, continuing from the starter code (keep any data " +
    "it defines). Meet every requirement of the text exactly (names, values, the output format) with the simplest constructs that do it. " +
    "Reply with only the code, no fence, no explanation.\n\n" +
    `Exercise:\n${spec.instructions}\n\nStarter code:\n${spec.starterCode ?? ""}` +
    feedback
  );
}

export function buildMissingExercisePrompt(lessonText: string, requestMessage: string, language: string): string {
  return (
    "Below is one step of a Python lesson that a student just read. Write ONE practical coding exercise for it, in " +
    "which the student writes code themselves. Rules: use ONLY Python syntax that appears in this lesson step or in " +
    `the already-taught facets listed in the request; write the instructions in ${language}; keep all code, ` +
    `identifiers and string values in English; starterCode holds only hint comments in ${language}, in words, no code. ` +
    "Give exact names, values and expected output, so that it is clear when the task is done, and no requirements that contradict each other. " +
    'Reply with ONLY a JSON object: {"instructions": "...", "starterCode": "..."}. ' +
    `${RUN_ENVIRONMENT_NOTE}\n\n` +
    `Request:\n${requestMessage}\n\nLesson step:\n${lessonText}`
  );
}

export function buildPreparedInputPrompt(instructions: string, starterCode: string): string {
  return (
    "An exercise says some input (a variable, a list, a function...) already exists in the student's editor. " +
    "Write ONLY the Python lines that create that prepared input, with concrete example values taken from the " +
    "text. Do NOT write the solution and no print(). If the starter code already defines everything, reply " +
    "exactly: OK. Reply with only code, no fence, no explanation.\n\n" +
    `Exercise text:\n${instructions}\n\nStarter code:\n${starterCode}`
  );
}

// The verdict that decides whether an exercise counts (see lib/chat/review-outcome.ts). It is asked separately, as structured
// output, instead of being read out of the review's prose. The model lists the task's requirements first and marks each one;
// the code decides "meets" from those marks. A single yes/no question let through a solution that silently broke a requirement
// (an empty list where the task asked for two numbers) in two tries out of two; going through the requirements one by one does not.
export const SOLUTION_VERDICT_SCHEMA = {
  type: "object",
  properties: {
    requirements: {
      type: "array",
      items: {
        type: "object",
        properties: { requirement: { type: "string" }, met: { type: "boolean" } },
        required: ["requirement", "met"],
      },
    },
  },
  required: ["requirements"],
} as const;

export function buildSolutionVerdictPrompt(
  task: string,
  code: string,
  run: { exitCode: number | null; stdout: string; stderr: string }
): string {
  return (
    "You check a student's solution of a Python exercise against the task. List EVERY concrete requirement the task states " +
    "(each name, each value or amount, how many items, the required construct, the exact output text, what must be returned " +
    "or printed) as short items, and for each one say whether the CODE meets it (met: true or false). Judge the code itself: " +
    'an empty list does not meet "a list of two numbers" even if the program runs. Reply with JSON ' +
    '{"requirements": [{"requirement": "...", "met": true}, ...]}.\n\n' +
    `Task:\n${task}\n\nCode:\n${code}\n\nRun result: exit code ${run.exitCode}\nstdout: ${run.stdout.trim() || "(nothing)"}\nstderr: ${run.stderr.trim() || "(nothing)"}`
  );
}

// Small tests of a named function or class, written from the task alone (see lib/langchain/solution-tests.ts). "rule" comes first: it ties the test to
// words of the task, so that a case the task says nothing about (an empty list, a negative number) is not invented.
export const SOLUTION_TESTS_SCHEMA = {
  type: "object",
  properties: {
    tests: {
      type: "array",
      items: {
        type: "object",
        properties: { rule: { type: "string" }, setup: { type: "string" }, check: { type: "string" } },
        required: ["rule", "setup", "check"],
      },
    },
  },
  required: ["tests"],
} as const;

export function buildSolutionTestsPrompt(task: string): string {
  return (
    "A student writes a Python function or class for the task below. Write 3-5 small tests that a wrong solution would fail. For each test:\n" +
    '- "rule": the words of the task that decide the result. No test for a case the task says nothing about.\n' +
    '- "setup": Python statements to run first, such as creating an object, separated by line breaks; an empty string if none are needed. The ' +
    "student's function or class already exists: never define it here.\n" +
    '- "check": one line of Python that is True for a correct solution, with the expected value worked out by hand on the right: ' +
    "`area(2, 3) == 6`, `join_names(['Ann', 'Bob']) == 'Ann, Bob'`. For an error the task asks for: `area(-1, 3) raises ValueError`.\n" +
    "Test the limits the task names (exactly zero, the empty list, a repeated item), other values than the example in the task, that an input list is not " +
    "changed and that objects or calls do not share data, each only if the task asks for it. Test returned values and attributes, never printed text.\n" +
    'Reply with JSON {"tests": [{"rule": "...", "setup": "...", "check": "..."}]}.\n\n' +
    `Task:\n${task}`
  );
}
