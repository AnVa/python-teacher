import { type NextRequest, NextResponse } from "next/server";
import { logEvent } from "@/lib/activity-log";
import { describeNotice, ensureDependencies } from "@/lib/python-packages";
import { createSession } from "@/lib/python-session";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const code = body?.code;
  if (typeof code !== "string" || code.length === 0) {
    return NextResponse.json({ error: "The code field is required" }, { status: 400 });
  }
  if (code.length > 20_000) {
    return NextResponse.json({ error: "Code is too long" }, { status: 400 });
  }

  // Install the packages the code imports first, so the student's run starts with them available. The
  // notices go back to the console, which prints them before the program's own output.
  const notices = await ensureDependencies(code);
  for (const n of notices) logEvent(describeNotice(n), n.kind === "installed" ? "success" : "error");
  const runId = await createSession(code);
  logEvent(`POST /api/py-session/start  runId=${runId} (${code.length} chars of code)`);
  return NextResponse.json({ runId, notices: notices.map(describeNotice) });
}
