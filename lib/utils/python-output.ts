// The last non-empty line of a Python process's stderr — the actual error ("NameError: ..."), shown in logs.
export function lastErrorLine(stderr: string): string | undefined {
  return stderr
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .pop();
}
