import { diffLines } from "diff";

// How the experiment chat changes a file: the whole new text of a file in a fence named after it (```file:main.py). Whole files, because a small
// model breaks patches: a wrong line number or a context line that is not quite the same.

export type ReplyPart =
  | { kind: "text"; markdown: string }
  // `complete` is false while the file is still being written, or when the reply was cut off: such a change must not be applied.
  | { kind: "change"; path: string; content: string; complete: boolean };

const OPENING_RE = /^\s*```\s*file:\s*(.+?)\s*$/;
const CLOSING_RE = /^\s*```\s*$/;

// Splits a (possibly unfinished) reply into ordinary text and file changes.
export function splitReply(reply: string): ReplyPart[] {
  const parts: ReplyPart[] = [];
  let text: string[] = [];
  let change: { path: string; lines: string[] } | null = null;
  const endText = () => {
    const markdown = text.join("\n").trim();
    if (markdown) parts.push({ kind: "text", markdown });
    text = [];
  };
  const endChange = (complete: boolean) => {
    if (change) parts.push({ kind: "change", path: change.path, content: `${change.lines.join("\n").trimEnd()}\n`, complete });
    change = null;
  };
  for (const line of reply.split("\n")) {
    const opening: RegExpExecArray | null = change ? null : OPENING_RE.exec(line);
    if (opening) {
      endText();
      change = { path: opening[1].replace(/^\.?\//, ""), lines: [] };
    } else if (change && CLOSING_RE.test(line)) endChange(true);
    else (change?.lines ?? text).push(line);
  }
  endChange(false);
  endText();
  return parts;
}

// The reply as the model should remember it: it gets the current files anew with every message, so old versions would only fill its memory.
export function withoutFileContents(reply: string): string {
  return splitReply(reply)
    .map((part) => (part.kind === "text" ? part.markdown : `[wrote a new version of ${part.path}]`))
    .join("\n\n");
}

export interface DiffLine {
  kind: "added" | "removed" | "same" | "gap";
  text: string;
}

const CONTEXT_LINES = 2;

// Without it a last line that only lacks its line break counts as changed.
const withFinalBreak = (text: string) => (text === "" || text.endsWith("\n") ? text : `${text}\n`);

// The changed lines with a little of what surrounds them; "gap" stands for the unchanged lines left out.
export function compactDiff(before: string, after: string): DiffLine[] {
  const lines = diffLines(withFinalBreak(before), withFinalBreak(after)).flatMap((part) =>
    part.value
      .replace(/\n$/, "")
      .split("\n")
      .map((text): DiffLine => ({ kind: part.added ? "added" : part.removed ? "removed" : "same", text }))
  );
  const nearChange = lines.map((_, i) => lines.slice(Math.max(0, i - CONTEXT_LINES), i + CONTEXT_LINES + 1).some((l) => l.kind !== "same"));
  return lines.flatMap((line, i): DiffLine[] => {
    if (nearChange[i]) return [line];
    return i === 0 || nearChange[i - 1] ? [{ kind: "gap", text: "" }] : [];
  });
}
