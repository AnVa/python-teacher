import { type NextRequest, NextResponse } from "next/server";
import { beginChatTurn, endChatTurn } from "@/lib/ollama-priority";
import { verifyLessonBlocks } from "@/lib/verify-lesson";

// The student is waiting on this (the lesson page shows the batch only after it), so it counts as a real
// chat turn for lib/ollama-priority.ts: a running background prefetch is aborted instead of competing with
// the repair calls for the single local Ollama slot.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.topicId !== "string" || !Array.isArray(body.blocks)) {
    return NextResponse.json({ error: "topicId and blocks are required" }, { status: 400 });
  }
  beginChatTurn();
  try {
    return NextResponse.json(await verifyLessonBlocks(body.blocks, body.topicId, typeof body.user === "string" ? body.user : undefined));
  } finally {
    endChatTurn();
  }
}
