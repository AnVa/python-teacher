import { type NextRequest, NextResponse } from "next/server";
import { beginChatTurn, endChatTurn } from "@/lib/ollama-priority";
import { repairMarkdownCode } from "@/lib/verify-lesson";

// Runs and repairs the ```python examples of a finished chat reply / exercise review (see repairMarkdownCode).
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.markdown !== "string") {
    return NextResponse.json({ error: "markdown is required" }, { status: 400 });
  }
  beginChatTurn();
  try {
    return NextResponse.json(await repairMarkdownCode(body.markdown));
  } finally {
    endChatTurn();
  }
}
