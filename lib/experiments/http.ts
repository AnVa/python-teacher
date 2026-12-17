import { NextResponse } from "next/server";
import { logEvent } from "@/lib/logging/activity-log";
import { ExperimentError } from "./store";
import type { ExperimentErrorCode } from "./types";

const HTTP_STATUS: Record<ExperimentErrorCode, number> = {
  "invalid-name": 400,
  "not-found": 404,
  exists: 409,
  "too-large": 413,
  "not-text": 415,
  failed: 500,
};

// Runs one file operation and answers with its result, or with the code of what went wrong.
export async function answer(operation: () => Promise<unknown>): Promise<NextResponse> {
  try {
    return NextResponse.json((await operation()) ?? { ok: true });
  } catch (err) {
    const code = err instanceof ExperimentError ? err.code : "failed";
    if (code === "failed") logEvent(`experiments: ${err instanceof Error ? err.message : String(err)}`, "error");
    return NextResponse.json({ error: code }, { status: HTTP_STATUS[code] });
  }
}

// The text fields of a JSON body; a missing one becomes "", which no operation accepts as a name.
export async function textFields<K extends string>(req: Request, ...keys: K[]): Promise<Record<K, string>> {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  return Object.fromEntries(keys.map((key) => [key, typeof body?.[key] === "string" ? body[key] : ""])) as Record<K, string>;
}
