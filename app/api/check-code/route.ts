import { type NextRequest, NextResponse } from "next/server";
import { checkCodeRuns } from "@/lib/check-code";
import { beginChatTurn, endChatTurn } from "@/lib/ollama-priority";

// Checks that a suggested solution actually works (see checkCodeRuns): a suggestion that compiled but crashed with a
// NameError on the normal path reached the editor (seen live).
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.code !== "string") {
    return NextResponse.json({ error: "code is required" }, { status: 400 });
  }
  beginChatTurn();
  try {
    return NextResponse.json(await checkCodeRuns(body.code, typeof body.instructions === "string" ? body.instructions : ""));
  } finally {
    endChatTurn();
  }
}
