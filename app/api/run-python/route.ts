import { type NextRequest, NextResponse } from "next/server";
import { logEvent } from "@/lib/logging/activity-log";
import { runPythonCode } from "@/lib/python/runner";
import { lastErrorLine } from "@/lib/utils/python-output";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const code = body?.code;
  if (typeof code !== "string" || code.length === 0) {
    logEvent("POST /api/run-python ← 400 The code field is required", "error");
    return NextResponse.json({ error: "The code field is required" }, { status: 400 });
  }
  if (code.length > 20_000) {
    logEvent("POST /api/run-python ← 400 Code is too long", "error");
    return NextResponse.json({ error: "Code is too long" }, { status: 400 });
  }

  logEvent(`POST /api/run-python  (${code.length} chars of code)`);
  const result = await runPythonCode(code);
  const errorLine = result.exitCode !== 0 ? lastErrorLine(result.stderr) : undefined;
  logEvent(
    `POST /api/run-python ← exit_code=${result.exitCode} in ${result.durationMs}ms${result.timedOut ? " (timed out)" : ""}` +
      (errorLine ? ` — ${errorLine}` : ""),
    result.exitCode === 0 ? "success" : "error"
  );
  return NextResponse.json(result);
}
