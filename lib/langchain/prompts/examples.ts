// Prompts of the helper calls (small, tool-free model requests). Text only: the calling code stays in its own module.

export function buildNonEnglishCodePrompt(code: string): string {
  return (
    "The Python code below has non-English identifiers, string content, or other text that should " +
    "be in English. Rewrite it so EVERY identifier/string/anything printed is in English, keeping the " +
    "exact same logic, structure, and behavior — don't add or remove functionality, just translate " +
    "names/content into natural English equivalents a Python tutorial would use. Keep # comments exactly as they " +
    "are (they may be in the student's language). Reply with ONLY the " +
    "corrected code, no explanation, no markdown fence, no surrounding text.\n\n" +
    code
  );
}

export function buildBrokenExamplePrompt(lastError: string | undefined, current: string): string {
  return (
    "The Python code below is meant to be a concrete, runnable example, but running it fails" +
    (lastError ? ` with: ${lastError}` : "") +
    ". Fix the cause of that error (if it's an abstract placeholder/pattern such as `for item in " +
    "sequence:` with names never defined, rewrite it into ONE concrete, complete, self-contained " +
    "example of the SAME construct with REAL values). Keep the example's idea, roughly its length and " +
    "any existing comments' intent; every name must be defined in the snippet and it must run " +
    "successfully. Reply with ONLY the corrected code, no explanation, no markdown fence, no " +
    "surrounding text.\n\n" +
    current
  );
}

export function buildConceptPrompt(prose: string): string {
  return `In 3-8 words, name the single Python concept this lesson text teaches. Reply with only the phrase.\n\n${prose}`;
}

export function buildDemonstratesPrompt(code: string): string {
  return (
    `In 3-8 words, name what this code demonstrates to a student reading it — which Python feature it shows in action ` +
    `(for example: default parameter values / calling with keyword arguments / positional order). Ignore any heading. ` +
    `Reply with only the phrase.\n\n${code}`
  );
}

export function buildSameConceptPrompt(explained: string, demonstrated: string): string {
  return (
    `Concept A: "${explained}"\nConcept B: "${demonstrated}"\nAre A and B the same Python concept, so that an example of B ` +
    `would be a correct illustration for a lesson about A? Related-but-different concepts (e.g. default values vs ` +
    `keyword arguments) are NOT the same, but an example that covers A together with its variants or edge cases ` +
    `(e.g. int() on a string, on a float and on bad input) IS a correct illustration. Reply with only YES or NO.`
  );
}

// `mustUse` is the function the lesson text is about (found by the code from the text itself): the abstract concept alone ("combining
// iterables into tuples") let the helper write list concatenation for a lesson about zip(), so the key term is named outright.
// `feedback` tells it what was wrong with the previous try.
export function buildReplacementExamplePrompt(
  explained: string,
  language: string,
  keepNames: string[],
  mustUse?: string,
  feedback = ""
): string {
  return (
    `Write ONE replacement code example (3-8 lines, runnable, ends with a print, English snake_case identifiers AND English string values, only # comments in ${language}) ` +
    `that demonstrates exactly this concept: "${explained}".` +
    (mustUse ? ` The lesson is about ${mustUse}(): the example MUST call ${mustUse}() and show what it returns or does.` : "") +
    (keepNames.length > 0 ? ` The lesson text refers to these names, so use them: ${keepNames.join(", ")}.` : "") +
    ` Reply with only the code, no fence, no explanation.${feedback}`
  );
}
