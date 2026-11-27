import { type NextRequest, NextResponse } from "next/server";
import { writeInput } from "@/lib/python-session";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const runId = body?.runId;
  const text = body?.text;
  if (typeof runId !== "string" || typeof text !== "string") {
    return NextResponse.json({ error: "The runId and text fields are required" }, { status: 400 });
  }
  const ok = writeInput(runId, text);
  return NextResponse.json({ ok });
}
