export interface ExperimentInfo {
  name: string;
  changedAt: string;
}

export interface FileEntry {
  // Relative to the experiment's folder, with "/" on every system.
  path: string;
  kind: "file" | "folder";
}

// Why the server refused; the interface shows its own text for each, in the student's language.
export type ExperimentErrorCode = "exists" | "invalid-name" | "not-found" | "not-text" | "too-large" | "failed";

// A script of an experiment to run.
export interface ProgramRequest {
  user: string;
  name: string;
  path: string;
}

// How the last run ended; the chat gets it with every message.
export interface LastRun {
  path: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
}
