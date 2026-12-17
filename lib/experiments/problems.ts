// A line of the open file to underline: a syntax error, or where the last run failed.
export interface CodeProblem {
  line: number;
  message: string;
}

const FRAME_RE = /^\s*File "(.+)", line (\d+)/;

// Where the last run failed inside the file `experiment/path`: the deepest line of the traceback that belongs to it (the ones below are in a library).
export function crashIn(stderr: string, experiment: string, path: string): CodeProblem | null {
  const ending = `/${experiment}/${path}`;
  const frames = stderr.split("\n").flatMap((line) => {
    const match = FRAME_RE.exec(line);
    return match?.[1].replaceAll("\\", "/").endsWith(ending) ? [Number(match[2])] : [];
  });
  const line = frames.at(-1);
  return line === undefined ? null : { line, message: stderr.trim().split("\n").at(-1) ?? "" };
}

// The syntax error of a Python text, or null; also null when the check is not available.
export async function findSyntaxProblem(code: string, signal: AbortSignal): Promise<CodeProblem | null> {
  try {
    const res = await fetch("/api/check-syntax", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
      signal,
    });
    const { valid, error, line } = (await res.json()) as { valid?: boolean; error?: string; line?: number };
    return valid === false && line ? { line, message: error ?? "SyntaxError" } : null;
  } catch {
    return null;
  }
}
