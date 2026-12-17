import { type NextRequest, NextResponse } from "next/server";
import { verifyLessonBlocks } from "@/lib/lesson/verify";
import { verifyOnce } from "@/lib/lesson/verify-cache";
import { beginChatTurn, endChatTurn } from "@/lib/ollama/priority";

// The student is waiting on this (the lesson page shows the batch only after it), so it counts as a real
// chat turn for lib/ollama/priority.ts: a running background prefetch is aborted instead of competing with
// the repair calls for the single local Ollama slot.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.topicId !== "string" || !Array.isArray(body.blocks)) {
    return NextResponse.json({ error: "topicId and blocks are required" }, { status: 400 });
  }
  beginChatTurn();
  try {
    const { blocks, topicId } = body;
    const user = typeof body.user === "string" ? body.user : undefined;
    return NextResponse.json(await verifyOnce(blocks, `${user}:${topicId}`, () => verifyLessonBlocks(blocks, topicId, user)));
  } finally {
    endChatTurn();
  }
}
