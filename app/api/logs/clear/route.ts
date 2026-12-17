import { NextResponse } from "next/server";
import { clearHistory } from "@/lib/logging/activity-log";

export async function POST() {
  clearHistory();
  return NextResponse.json({ ok: true });
}
