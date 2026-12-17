import type { UiStringKey } from "@/lib/i18n";
import type { ExperimentErrorCode, ExperimentInfo, FileEntry } from "./types";

// The browser's side of /api/experiments.

export class ExperimentRequestError extends Error {
  constructor(public code: ExperimentErrorCode) {
    super(code);
  }
}

const ERROR_TEXT: Record<ExperimentErrorCode, UiStringKey> = {
  exists: "fileExists",
  "invalid-name": "invalidName",
  "not-found": "fileNotFound",
  "not-text": "fileNotText",
  "too-large": "fileTooLarge",
  failed: "operationFailed",
};

export const errorCodeOf = (err: unknown): ExperimentErrorCode => (err instanceof ExperimentRequestError ? err.code : "failed");
export const errorText = (err: unknown): UiStringKey => ERROR_TEXT[errorCodeOf(err)];

// The browser finishes a `keepalive` request after the page is closed, but accepts only small ones (64 KB, up to 3 bytes a character here).
const KEEPALIVE_MAX_CHARS = 20_000;

async function call<T>(method: string, url: string, body?: object): Promise<T> {
  const json = body && JSON.stringify(body);
  const res = await fetch(url, {
    method,
    ...(json && { headers: { "Content-Type": "application/json" }, body: json, keepalive: json.length <= KEEPALIVE_MAX_CHARS }),
  });
  const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (res.ok && data) return data;
  throw new ExperimentRequestError(data?.error && data.error in ERROR_TEXT ? (data.error as ExperimentErrorCode) : "failed");
}

const EXPERIMENTS_URL = "/api/experiments";
const FILES_URL = "/api/experiments/files";

export async function fetchExperiments(user: string): Promise<ExperimentInfo[]> {
  return (await call<{ experiments: ExperimentInfo[] }>("GET", `${EXPERIMENTS_URL}?${new URLSearchParams({ user })}`)).experiments;
}

export const createExperiment = (user: string, name: string) => call("POST", EXPERIMENTS_URL, { user, name });
export const deleteExperiment = (user: string, name: string) => call("DELETE", EXPERIMENTS_URL, { user, name });

export type FilesClient = ReturnType<typeof filesClient>;

// The files of one experiment.
export function filesClient(user: string, name: string) {
  return {
    list: async () => (await call<{ entries: FileEntry[] }>("GET", `${FILES_URL}?${new URLSearchParams({ user, name })}`)).entries,
    read: async (path: string) =>
      (await call<{ content: string }>("GET", `${FILES_URL}?${new URLSearchParams({ user, name, path })}`)).content,
    create: (path: string, kind: FileEntry["kind"]) => call("POST", FILES_URL, { user, name, path, kind }),
    write: (path: string, content: string) => call("PUT", FILES_URL, { user, name, path, content }),
    rename: (path: string, newPath: string) => call("PATCH", FILES_URL, { user, name, path, newPath }),
    remove: (path: string) => call("DELETE", FILES_URL, { user, name, path }),
  };
}
