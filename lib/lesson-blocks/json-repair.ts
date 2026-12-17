// A real case: the model wrote `"question ": ...` (trailing space inside the key), so the question was seen
// as missing. Trims object keys in place, like dropBlankQuizOptions — called from both spec guards.
export function trimObjectKeys(value: unknown): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  for (const key of Object.keys(v)) {
    const trimmed = key.trim();
    if (trimmed !== key && !(trimmed in v)) {
      v[trimmed] = v[key];
      delete v[key];
    }
  }
}

// The model sometimes appends trailing garbage after an otherwise complete, valid JSON object inside a
// ```quiz/```exercise fence — the observed real case is leaked tool-call XML noise (e.g.
// `</parameter>\n</function>\n</tool_call>`) that it started writing right after finishing the block,
// before actually closing the markdown fence. A plain `JSON.parse` rejects the whole string even though
// the quiz/exercise JSON in front of the garbage is perfectly valid on its own. This scans for the first
// balanced top-level `{...}` (respecting quoted strings and escapes) and parses only that, discarding
// whatever follows — safe because it only ever discards content AFTER the object has already fully
// closed, so it can never misinterpret or truncate a value that was genuinely meant to continue.
export function parseLeadingJsonObject(text: string): unknown | null {
  const start = text.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

// A harsher variant of the same leaked-tool-call-noise problem: the model sometimes doesn't even finish
// the JSON before starting to leak tool-call XML — it breaks off mid-string (no closing quote at all) and
// starts writing `</parameter>`/`</function>`/`</tool_call>` right there (a real observed case: an
// exercise's "instructions" string cut off mid-sentence). parseLeadingJsonObject() can't help here — the
// string/object never actually closes, so it never finds a balanced `}` to stop at. This instead cuts the
// text at the first such leaked tag, then force-closes whatever was left open (the string, if we're still
// inside one, followed by any still-open `{`/`[`) — turning an unparseable fragment into valid, if
// slightly truncated, JSON. The truncation is visible (the exercise's last sentence may end abruptly), but
// that's still far better than showing the raw JSON and XML noise verbatim, which is what happened before.
export const LEAKED_TOOL_CALL_TAG_RE = /<\/?tool_call\b[^>]*>|<\/?function\b[^>]*>|<\/?parameter\b[^>]*>/i;

export function closeTruncatedJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start === -1) return null;
  let inString = false;
  let escaped = false;
  const stack: string[] = [];
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") stack.push(ch);
    else if (ch === "}" || ch === "]") stack.pop();
  }
  let result = text.slice(start).replace(/[\s,]+$/, "");
  if (inString) result += '"';
  for (let i = stack.length - 1; i >= 0; i--) result += stack[i] === "{" ? "}" : "]";
  return result;
}

export function parseTruncatedBeforeLeak(text: string): unknown | null {
  const leak = text.match(LEAKED_TOOL_CALL_TAG_RE);
  if (!leak || leak.index === undefined) return null;
  const closed = closeTruncatedJsonObject(text.slice(0, leak.index));
  if (!closed) return null;
  try {
    return JSON.parse(closed);
  } catch {
    return null;
  }
}

// Yet another quoting-convention slip, distinct from the embedded-double-quote trap
// (parseExerciseWithEmbeddedQuotes) below: the model sometimes writes a JSON string value using Python's
// single-quote syntax instead of JSON's double quotes — a real observed case in a quiz's "options" array,
// demonstrating the three ways to write a Python string literal: `["'Hi'", '"Hi"', "'''Hi'''"]`. The first
// and third elements are valid JSON (ordinary double-quoted strings whose CONTENT happens to contain
// single/triple quote characters — JSON never requires escaping those). The second, `'"Hi"'`, opens with a
// bare `'`, which isn't valid JSON syntax at all — `JSON.parse` rejects the whole object, and neither
// existing repair function above can help (both only track double-quote string state, so they just see an
// unbalanced token and fail the same way). Fixed by rewriting any top-level `'...'` token (i.e. one that
// starts outside of an ordinary "..." JSON string) into a properly-escaped JSON "..." string before any
// parse attempt. Skips real double-quoted strings entirely (tracked the same way every function above
// tracks them), so an apostrophe inside a normal string value ("don't") is never touched — only a `'`
// genuinely appearing where JSON syntax expects a value/wraps it is a candidate. A no-op (byte-identical
// output) on text with no such token, so it's always safe to run first, even on already-valid JSON.
export function encodeJsonStringLiteral(raw: string): string {
  let out = '"';
  for (const ch of raw) {
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else out += ch;
  }
  return out + '"';
}

// Reads a single-quoted token that starts at `start` (the opening quote). Returns its text and the index after the closing quote, or null
// when there is no closing quote (it cannot safely be converted).
function readSingleQuoted(text: string, start: number): { raw: string; end: number } | null {
  let raw = "";
  let j = start + 1;
  while (j < text.length) {
    const c = text[j];
    if (c === "\\" && (text[j + 1] === "'" || text[j + 1] === "\\")) {
      raw += text[j + 1];
      j += 2;
    } else if (c === "'") {
      return { raw, end: j + 1 };
    } else {
      raw += c;
      j++;
    }
  }
  return null;
}

// Inside a double-quoted JSON string: an invalid escape (a real case: "к\о\д" — a backslash before a Cyrillic letter) makes JSON.parse
// reject the whole quiz. The backslash is kept as a literal character instead (emitted as "\\\\") so the rest of the object still parses;
// valid escapes pass through unchanged.
function stepInsideDoubleQuoted(text: string, i: number, state: { inDouble: boolean; escaped: boolean }): { out: string; next: number } {
  const ch = text[i];
  if (!state.escaped && ch === "\\" && i + 1 < text.length && !'"\\/bfnrtu'.includes(text[i + 1])) return { out: "\\\\", next: i + 1 };
  if (state.escaped) state.escaped = false;
  else if (ch === "\\") state.escaped = true;
  else if (ch === '"') state.inDouble = false;
  return { out: ch, next: i + 1 };
}

export function normalizeSingleQuotedJsonStrings(text: string): string {
  let out = "";
  const state = { inDouble: false, escaped: false };
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (state.inDouble) {
      const step = stepInsideDoubleQuoted(text, i, state);
      out += step.out;
      i = step.next;
      continue;
    }
    if (ch === '"') state.inDouble = true;
    // A bare '...' where JSON expects a value becomes a proper "..." string. With no closing quote it is left as it is, and JSON.parse
    // fails normally, same as before this function existed.
    const single = ch === "'" ? readSingleQuoted(text, i) : null;
    if (single) {
      out += encodeJsonStringLiteral(single.raw);
      i = single.end;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

// Python literals written where JSON needs a value — a quiz about falsy values had `"options": ["0", "", None]`
// (seen live), which isn't JSON, so the whole quiz showed as raw text. Outside strings, a bare None/True/False becomes
// the STRING "None"/"True"/"False": in a quiz they are option texts, and turning None into null would make the option
// disappear and shift every correct index after it.
export function pythonLiteralsToJsonStrings(text: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      out += ch;
      if (ch === "\\") {
        out += text[i + 1] ?? "";
        i++;
      } else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    const m = /^(None|True|False)\b/.exec(text.slice(i));
    if (m && !/\w/.test(text[i - 1] ?? "")) {
      out += `"${m[1]}"`;
      i += m[1].length - 1;
      continue;
    }
    out += ch;
  }
  return out;
}

export function parseBlockJson(body: string): unknown | null {
  const normalized = normalizeSingleQuotedJsonStrings(body);
  try {
    return JSON.parse(normalized.trim());
  } catch {
    // fall through to the repairs below
  }
  try {
    return JSON.parse(pythonLiteralsToJsonStrings(normalized).trim());
  } catch {
    return parseLeadingJsonObject(normalized) ?? parseTruncatedBeforeLeak(normalized);
  }
}

// A different, still-recurring variant of the "unescaped quote inside a JSON string value" problem
// documented in docs/DECISIONS.md (the model was told to use single quotes/backticks for quoted content inside
// instructions/question, but real double quotes still show up whenever the model demonstrates an actual
// Python string literal, e.g. writing `+ ", " +` as a separator example instead of `+ ', ' +`). A general
// "just escape every stray quote" repair is unsafe — docs/DECISIONS.md deliberately avoided it, because an
// embedded quote immediately followed by a comma is indistinguishable from a real value terminator without
// knowing the schema. But `exercise`'s schema IS fixed and known here (exactly "instructions" then an
// optional "starterCode", both plain strings, in that order) — so instead of guessing from punctuation
// alone, this scans for the EXACT continuation a genuine terminator would have (", "starterCode": "` or a
// closing `}`) and treats every other unescaped quote as literal content of the current value. Safe
// specifically because it only ever runs after strict JSON.parse has already failed.
export function decodeJsonStringBody(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "\\" && i + 1 < raw.length) {
      const next = raw[i + 1];
      if (next === "n") out += "\n";
      else if (next === "t") out += "\t";
      else if (next === "r") out += "\r";
      else if (next === '"' || next === "\\" || next === "/") out += next;
      else if (next === "u" && i + 5 < raw.length) {
        out += String.fromCharCode(parseInt(raw.slice(i + 2, i + 6), 16));
        i += 4;
      } else out += next;
      i++;
    } else {
      out += raw[i];
    }
  }
  return out;
}

export function scanStringValue(
  text: string,
  start: number,
  endPatterns: RegExp[]
): { value: string; end: number; matchedPatternIndex: number } | null {
  let raw = "";
  let i = start;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) {
      raw += ch + text[i + 1];
      i += 2;
      continue;
    }
    if (ch === '"') {
      for (let p = 0; p < endPatterns.length; p++) {
        const re = endPatterns[p];
        re.lastIndex = i + 1;
        const m = re.exec(text);
        if (m && m.index === i + 1) {
          return { value: decodeJsonStringBody(raw), end: i + 1 + m[0].length, matchedPatternIndex: p };
        }
      }
      raw += ch; // not a real terminator (no expected continuation follows) — literal content
      i++;
      continue;
    }
    raw += ch;
    i++;
  }
  return null;
}

// Unlike FENCE_RE (which only looks for ```quiz/```exercise), this looks for ANY fenced block opener —
// the whole point is to catch a quiz that landed in the wrong fence type (```json or no tag at all). Only
// the OPENER is matched here, deliberately: a first version matched up to the next literal ``` to find the
// closing fence too, and broke on a real case where a question's own text quoted a nested ```python example
// inside its JSON string value — the lazy match stopped at that INNER ``` instead of the real closing one,
// truncating the JSON mid-object. findBalancedJsonObjectSpan() below finds the true end by tracking JSON
// string/brace state instead (the same technique parseLeadingJsonObject uses), which naturally ignores
// backticks entirely, wherever they appear inside string values.
export const FENCE_OPENER_RE = /```(\w*)\n/g;

export function findBalancedJsonObjectSpan(text: string, fromIndex: number): { start: number; end: number } | null {
  const start = text.indexOf("{", fromIndex);
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return { start, end: i + 1 };
    }
  }
  return null;
}
