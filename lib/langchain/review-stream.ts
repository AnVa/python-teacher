import { logEvent } from "@/lib/logging/activity-log";
import { createHelperModel } from "@/lib/ollama/config";
import { REVIEW_SCHEMA } from "./prompts/exercise";

// The review of a solution is written as structured data, not as free text: a verdict, the problems with their fixes and a few tips,
// each tip with an example that may be null ("nothing new to show"). Free text kept producing what the student had to be spared:
// the student's own function again, an "Output" box that belonged to nothing, tips without a bullet. With a slot for "no example"
// the model chooses per tip, and the format is no longer its job: the app turns the data into markdown (renderReview).
//
// It still appears as it is written. The JSON grows while the model generates it; every time a value is complete the review so far is
// rendered and only the new part is sent on, so the reply is append-only like any other.

interface ReviewProblem {
  issue?: unknown;
  fixed_code?: unknown;
}
interface ReviewTip {
  about?: unknown;
  why?: unknown;
  example?: unknown;
  later_note?: unknown;
}
export interface ReviewData {
  verdict?: unknown;
  problems?: unknown;
  tips?: unknown;
}

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
// A snippet the model wrapped in a fence, or left with literal "\n": plain code only.
const code = (v: unknown): string =>
  text(v)
    .replace(/^```\w*\n?/, "")
    .replace(/\n?```$/, "")
    .trim();

// What a tip is about: a line or construct of code goes in backticks, a plain phrase in bold (stars inside it would break the bold). A phrase
// with its own `code` in it keeps those backticks: cutting the outer ones would turn code and text around in the rest of the sentence.
function tipTitle(raw: string): string {
  const about = raw.replace(/^`+([^`]*)`+$/, "$1");
  if (about.includes("`")) return `**${about}**`;
  return /[()=.*_[\]:]/.test(about) ? `\`${about}\`` : `**${about}**`;
}

// The markdown of the review so far. Parts only ever get appended, never changed, so the text of an earlier state is a prefix of a later one.
export function renderReview(data: ReviewData): string {
  const parts: string[] = [];
  if (text(data.verdict)) parts.push(text(data.verdict));
  for (const p of (Array.isArray(data.problems) ? data.problems : []) as ReviewProblem[]) {
    if (!p || !text(p.issue)) continue;
    parts.push(`- ${text(p.issue)}`);
    if (code(p.fixed_code)) parts.push("```python\n" + code(p.fixed_code) + "\n```");
  }
  for (const t of (Array.isArray(data.tips) ? data.tips : []) as ReviewTip[]) {
    if (!t || !text(t.about) || !text(t.why)) continue;
    parts.push(`- ${tipTitle(text(t.about))} — ${text(t.why)}`);
    if (code(t.example)) parts.push("```py\n" + code(t.example) + "\n```");
    if (text(t.later_note)) parts.push(`💡 ${text(t.later_note).replace(/^💡\s*/, "")}`);
  }
  return parts.join("\n\n");
}

// The JSON read so far, as far as it is certain: cut after the last string value that is complete (followed by "," "}" or "]"), the
// open brackets closed. A value still being written is not part of it. Returns null while nothing is complete.
export function completeJsonPrefix(raw: string): ReviewData | null {
  const stack: string[] = [];
  let cut = -1;
  let cutStack: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < raw.length && raw[j] !== '"') j += raw[j] === "\\" ? 2 : 1;
      if (j >= raw.length) break; // the string is still open
      let k = j + 1;
      while (k < raw.length && /\s/.test(raw[k])) k++;
      if (k < raw.length && /[,}\]]/.test(raw[k])) {
        cut = j + 1;
        cutStack = [...stack];
      }
      i = j;
    } else if (ch === "{" || ch === "[") stack.push(ch);
    else if (ch === "}" || ch === "]") stack.pop();
  }
  if (cut < 0) return null;
  const closers = [...cutStack]
    .reverse()
    .map((c) => (c === "{" ? "}" : "]"))
    .join("");
  try {
    return JSON.parse(raw.slice(0, cut) + closers) as ReviewData;
  } catch {
    return null;
  }
}

// Streams the review of `messages` (the system text and the request with the student's code in it), calling `emit` with each new piece of
// the markdown. Returns the full markdown, or null when the model's JSON could not be read (the caller then falls back to a free-text review).
export async function streamStructuredReview(
  messages: { role: "system" | "user"; content: string }[],
  emit: (piece: string) => void,
  signal?: AbortSignal
): Promise<string | null> {
  const model = createHelperModel("review", { format: REVIEW_SCHEMA, maxTokens: 1500 });
  let raw = "";
  let emitted = "";
  const send = (full: string) => {
    if (full.length > emitted.length && full.startsWith(emitted)) {
      emit(full.slice(emitted.length));
      emitted = full;
    }
  };
  // Seen live: after a field the model could not fill the way the schema demands, it wrote spaces and line breaks for minutes (they are
  // valid JSON, so nothing stopped it). A long run of white space, or a reply far longer than any review, ends the generation; what is
  // complete by then is the review.
  const stop = new AbortController();
  const both = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
  let degenerate = false;
  try {
    for await (const chunk of await model.stream(messages, { signal: both })) {
      raw += typeof chunk.content === "string" ? chunk.content : "";
      const partial = completeJsonPrefix(raw);
      if (partial) send(renderReview(partial));
      if (/\s{60}$/.test(raw) || raw.length > 8000) {
        degenerate = true;
        logEvent(
          `review: the generation drifted into white space or ran on (${raw.length} chars) — stopping it and keeping what is complete`,
          "error"
        );
        stop.abort();
        break;
      }
    }
  } catch (err) {
    if (!degenerate && !emitted) throw err;
    if (!degenerate)
      logEvent(
        `review: the generation broke off (${err instanceof Error ? err.message : String(err)}) — keeping the part already shown`,
        "error"
      );
  }
  // The finished JSON, or (after a stop or a break) what is complete of it.
  let data: ReviewData | null = null;
  try {
    data = JSON.parse(raw) as ReviewData;
  } catch {
    data = completeJsonPrefix(raw);
  }
  const finalText = data ? renderReview(data) : emitted;
  if (!finalText.trim()) {
    logEvent("review: the model's JSON could not be read — falling back to a text review", "error");
    return null;
  }
  send(finalText);
  return finalText;
}
