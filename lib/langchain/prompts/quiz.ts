// Prompts of the helper calls (small, tool-free model requests). Text only: the calling code stays in its own module.

export function buildQuizRecoveryPrompt(markdown: string): string {
  return (
    "The text below is a multiple-choice quiz question that was written as plain prose instead of " +
    'structured data: a question followed by lettered options ("A) ...", "Б. ...", etc.). Convert it ' +
    'into a single JSON object with this exact shape: {"question": "...", "options": ["...", ...], ' +
    '"explanation": "...", "correctIndex": <number>}. Strip the letter prefixes from each option\'s text — ' +
    "options should contain only the answer text itself. The correct answer is NOT marked anywhere in " +
    "the text: work it out in the explanation first, then give its 0-based index in the options array you " +
    "produce. Keep the question/options/explanation text in " +
    "whatever language the original text is written in. Reply with ONLY the JSON object, no other " +
    "text.\n\n" +
    markdown
  );
}

// The helper lists EVERY option that is a correct answer, instead of picking one: asked for "the" answer, a small model took the
// marked option and never noticed that a second option said the same thing (seen live: `'b'` and "the second operand" for
// `a or b` with both operands falsy; the student chose `'b'` and was told it was wrong). `output` is what the question's code
// really printed when it was run: the helper cannot execute code in its head reliably.
// Every option is judged on its own, after the answer is worked out in words: naming the numbers at once, without any reasoning, was right on
// 16 of 21 labelled questions, this form on 19 (and 36 of 42 against 31 together with the questions about code).
export const OPTION_VERDICTS_SCHEMA = {
  type: "object",
  properties: {
    answer: { type: "string" },
    options: {
      type: "array",
      items: {
        type: "object",
        properties: { number: { type: "integer" }, why: { type: "string" }, correct: { type: "boolean" } },
        required: ["number", "why", "correct"],
      },
    },
  },
  required: ["answer", "options"],
} as const;

export function buildBlindAnswerPrompt(q: { question: string; options: string[]; code?: string }, output?: string): string {
  return (
    'Check the options of this Python quiz question one by one. First write in "answer" the true answer in your own words, worked out ' +
    'from what Python really does (trace the code step by step). Then for EVERY option say in "why" (a few words) what is true about it, ' +
    'and in "correct" whether it is a correct answer. Several options, or none, can be correct.\n' +
    'Reply with JSON {"answer": "...", "options": [{"number": 0, "why": "...", "correct": false}, ...]}.\n\n' +
    `Question: ${q.question}\n` +
    (q.code ? `Code:\n${q.code}\n` : "") +
    (output !== undefined ? `Output of this code when it was run:\n${output.trim() || "(nothing printed)"}\n` : "") +
    q.options.map((o, i) => `${i}: ${o}`).join("\n")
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
    "Below is one step of a Python lesson that a student just read. Write 1-2 multiple-choice questions on it.\n" +
    `- Question, options and explanation are in ${language}; code is in English.\n` +
    "- Check understanding of the idea (what happens, why, which one fits), not memory of the text or of its example.\n" +
    '- A question about a piece of code (what it prints, returns or leaves in a variable) has that code in "code", never inside "question": a new small ' +
    "program that prints exactly once, as its last line, with everything it needs to run (the data, the definition of every function it uses). If it calls input(), the question says what the user " +
    "types. It never shows the answer.\n" +
    '- A question about the idea (why, when, which one fits) has no "code" and does not mention any code or example: the student does not see the lesson ' +
    "while answering.\n" +
    "- Exactly one option is right and no two options mean the same. The question asks for the same kind of thing as the options (a value, a " +
    "call, a definition). An option that is code is in backticks.\n" +
    '- When several options really are right, use "type": "multiple" and "correctIndexes": [numbers] instead of "correctIndex"; the question then ' +
    "says to select all that apply.\n" +
    'Reply with ONLY a JSON array, fields in this order: [{"question": "...", "code": "only if needed", "options": ["...", "..."], ' +
    '"explanation": "why the right option is right", "correctIndex": <its number, from 0>}].\n\n' +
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
