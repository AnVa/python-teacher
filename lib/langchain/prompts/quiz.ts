// Prompts of the helper calls (small, tool-free model requests). Text only: the calling code stays in its own module.

export function buildQuizRecoveryPrompt(markdown: string): string {
  return (
    "The text below is a multiple-choice quiz question that was written as plain prose instead of " +
    'structured data: a question followed by lettered options ("A) ...", "Б. ...", etc.). Convert it ' +
    'into a single JSON object with this exact shape: {"question": "...", "options": ["...", ...], ' +
    '"correctIndex": 0, "explanation": "..."}. Strip the letter prefixes from each option\'s text — ' +
    "options should contain only the answer text itself. The correct answer is NOT marked anywhere in " +
    "the text — work it out yourself and give its 0-based index in the options array you produce, " +
    "plus a short explanation of why it's correct. Keep the question/options/explanation text in " +
    "whatever language the original text is written in. Reply with ONLY the JSON object, no other " +
    "text.\n\n" +
    markdown
  );
}

// The helper lists EVERY option that is a correct answer, instead of picking one: asked for "the" answer, a small model took the
// marked option and never noticed that a second option said the same thing (seen live: `'b'` and "the second operand" for
// `a or b` with both operands falsy; the student chose `'b'` and was told it was wrong). `output` is what the question's code
// really printed when it was run: the helper cannot execute code in its head reliably.
export const CORRECT_OPTIONS_SCHEMA = {
  type: "object",
  properties: { correct: { type: "array", items: { type: "integer" } } },
  required: ["correct"],
} as const;

export function buildBlindAnswerPrompt(q: { question: string; options: string[]; code?: string }, output?: string): string {
  const options = q.options.map((o, i) => `${i}: ${o}`).join("\n");
  return (
    "Answer this Python quiz question. Think about what Python really does. List the number of EVERY option that is a correct " +
    "answer to the question. Options that say the same thing in different words are ALL correct (for example a value and " +
    'its description). If no option is correct, list none. Reply with JSON {"correct": [numbers]}.\n\n' +
    `Question: ${q.question}\n` +
    (q.code ? `Code:\n${q.code}\n` : "") +
    (output !== undefined ? `Output of this code when it was run:\n${output.trim() || "(nothing printed)"}\n` : "") +
    options
  );
}

export function buildQuestionRepairPrompt(q: { question: string; options: string[]; correctIndex?: number; explanation?: string }): string {
  const options = q.options.map((o, i) => `${i}: ${o}`).join("\n");
  return (
    `This Python quiz question is wrong: option ${q.correctIndex} is marked correct, but by real Python behaviour ` +
    `it isn't the one correct answer. Rewrite ONLY the question sentence (same language, same topic) so that option ` +
    `${q.correctIndex} becomes the single correct answer and the explanation below fits it. Reply with only the new ` +
    `question sentence.\n\nQuestion: ${q.question}\n${options}\nExplanation: ${q.explanation ?? ""}`
  );
}

export function buildMissingQuizPrompt(lessonText: string, language: string): string {
  return (
    "Below is one step of a Python lesson that a student just read. Write 1-2 multiple-choice questions that check " +
    `understanding of the CONCEPT this step teaches, not of its example: never name a function or variable from the lesson text unless its full code is in "code" (a new small example is better). ` +
    `Question texts, options and explanations in ${language}; any code in English. ` +
    "Exactly one correct option per question, and the options must differ in meaning (never two that say the same thing in different words). If the code calls input(), the question says what the user types. " +
    "The question and its options must be the same kind (options that are function definitions -> the question asks which definition, never 'which call'; values -> a value). " +
    'The "code" holds only what the question stands on (a definition, data), never the correct option or a line equal to it (if the options are calls, the code is the definition without any of those calls). Write the options first, then the code. A question about calling a function that is not a built-in puts the definition of that function in "code" (nobody can judge a call without the parameters). An option that is code is written in backticks. Use "type": "multiple" with "correctIndexes" for a question where several options are right (the question then says \'select all that apply\'). ' +
    'Code the question is about goes in a "code" field, never inside ' +
    'the question text, and it never contains the answer (no min(x) under "which function finds the smallest?"). Reply with ONLY a JSON array: [{"question": "...", "code": "optional", "options": ["...", ' +
    '"..."], "correctIndex": 0, "explanation": "..."}].\n\n' +
    `Lesson step:\n${lessonText}`
  );
}

// A separate, narrow question about the options themselves. "Which options are correct" did not always expose two options that
// mean the same thing (`True` and "истина" for `bool(5)`), so the options are also compared with each other directly.
export const DUPLICATE_OPTIONS_SCHEMA = {
  type: "object",
  properties: { same: { type: "array", items: { type: "array", items: { type: "integer" } } } },
  required: ["same"],
} as const;

export function buildDuplicateOptionsPrompt(q: { question: string; options: string[] }): string {
  return (
    "Below are the answer options of a quiz question. Find pairs of options that MEAN THE SAME THING: the same value written two " +
    "ways, a value and its description, or a word and its translation (for example 'b' and 'the second operand', or 'True' and " +
    '"истина"). Options that merely look alike but mean different things are not a pair. Reply with JSON {"same": [[i, j], ...]} ' +
    "using the option numbers, or an empty list.\n\n" +
    `Question: ${q.question}\n` +
    q.options.map((o, i) => `${i}: ${o}`).join("\n")
  );
}

// A pair found by the options check is confirmed by this narrow question before a question is thrown out: the wide one once
// called "None is returned" and "an error is raised" the same thing (seen live, twice), and a sound question was lost.
export function buildSamePairPrompt(question: string, a: string, b: string): string {
  return (
    "Two answer options of a quiz question. Do they mean exactly the same thing, so that choosing either one is equally right? " +
    "The same value written two ways or in two languages (True and Истина), or a value and its description, ARE the same. Options that merely " +
    "belong to the same topic, or are two different outcomes, are NOT the same. Reply with only YES or NO.\n\n" +
    `Question: ${question}\nOption A: ${a}\nOption B: ${b}`
  );
}

// Do the question and its options fit together (a question asking for "a call" with function definitions as options was seen live)? The
// helper first says WHAT the question asks for and WHAT the options are, then whether those are the same kind: a bare YES/NO called a plain
// "what will len([1, 2, 3]) return?" over 2/3/4 a mismatch. A "no" is repaired by rewording the question sentence (buildQuestionKindRepairPrompt).
export const QUESTION_FIT_SCHEMA = {
  type: "object",
  properties: { asks_for: { type: "string" }, options_are: { type: "string" }, same_kind: { type: "boolean" } },
  required: ["asks_for", "options_are", "same_kind"],
} as const;

export function buildQuestionFitsOptionsPrompt(q: { question: string; options: string[]; code?: string }): string {
  return (
    "A quiz question and its answer options. Say in a few words WHAT KIND of thing the question asks for (a value, a type, a function " +
    "call, a function definition, a line of code, an explanation...) and WHAT KIND of thing the options are, then whether they are the " +
    "same kind (same_kind). A value asked for and values given is the same kind, even when the question contains code. They are NOT " +
    "the same kind when, for example, the question asks which CALL and the options are function definitions, or asks for a value and " +
    'the options are explanations. Reply with JSON {"asks_for": "...", "options_are": "...", "same_kind": true}.\n\n' +
    `Question: ${q.question}\n` +
    (q.code ? `Code:\n${q.code}\n` : "") +
    q.options.map((o, i) => `${i}: ${o}`).join("\n")
  );
}

export function buildQuestionKindRepairPrompt(q: { question: string; options: string[] }): string {
  return (
    "The question below does not fit its options (it asks for one kind of thing and the options are another). Rewrite ONLY the question " +
    "sentence (same language, same topic, same meaning) so that it asks for exactly the kind of thing the options are. Do not change " +
    'what the right answer is. The sentence must be grammatically correct (agree the words: "Какое из следующих определений…"). Reply with only the new question sentence.\n\n' +
    `Question: ${q.question}\n` +
    q.options.map((o, i) => `${i}: ${o}`).join("\n")
  );
}
