import { type NextRequest, NextResponse } from "next/server";
import { stopSession } from "@/lib/python-session";

// The interactive console's "Stop" button.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const runId = body?.runId;
  if (typeof runId !== "string") {
    return NextResponse.json({ error: "The runId field is required" }, { status: 400 });
  }
  return NextResponse.json({ ok: stopSession(runId) });
}
