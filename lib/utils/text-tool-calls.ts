// Some models write a tool call as plain text ("run_python(code=...)") instead of making the call, or repeat the name of a tool
// they were once told about. The student must not see it. This file finds and removes such calls; the page uses it on every
// reply it shows. (The model has no tools that change progress any more, so nothing is carried out from such text.)

const TOOL_NAMES = ["update_progress", "log_session", "read_progress", "get_topic", "add_topic", "run_python", "web_search", "fetch_url"];
const CALL_START_RE = new RegExp(`\\b(${TOOL_NAMES.join("|")})\\s*\\(`, "g");

export interface TextToolCall {
  name: string;
  argsText: string;
  start: number; // index of the tool name
  end: number; // index just after the closing parenthesis
}

// The closing parenthesis of the call, skipping quoted strings (a summary can contain brackets and quotes).
function findClosingParen(text: string, from: number): number {
  let quote: string | null = null;
  let depth = 1;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")" && --depth === 0) return i;
  }
  return -1;
}

export function findTextToolCalls(text: string): TextToolCall[] {
  const calls: TextToolCall[] = [];
  CALL_START_RE.lastIndex = 0;
  let m: RegExpExecArray | null = CALL_START_RE.exec(text);
  while (m !== null) {
    const argsStart = m.index + m[0].length;
    const close = findClosingParen(text, argsStart);
    if (close === -1) break; // an unfinished call (the reply was cut off): left as it is
    calls.push({ name: m[1], argsText: text.slice(argsStart, close), start: m.index, end: close + 1 });
    CALL_START_RE.lastIndex = close + 1;
    m = CALL_START_RE.exec(text);
  }
  return calls;
}

// The text without the calls; a line left empty by the removal goes away too.
export function stripTextToolCalls(text: string): string {
  const calls = findTextToolCalls(text);
  if (calls.length === 0) return text;
  let out = "";
  let last = 0;
  for (const c of calls) {
    out += text.slice(last, c.start);
    last = c.end;
  }
  out += text.slice(last);
  return out
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
