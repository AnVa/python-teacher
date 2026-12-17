import { type NextRequest, NextResponse } from "next/server";
import { type LogEntry, logEvent } from "@/lib/logging/activity-log";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const message = body?.message;
  if (typeof message !== "string" || message.length === 0) {
    return NextResponse.json({ error: "The message field is required" }, { status: 400 });
  }
  const level: LogEntry["level"] = body?.level === "error" || body?.level === "success" ? body.level : "info";
  logEvent(`[client] ${message}`, level);
  return NextResponse.json({ ok: true });
}
