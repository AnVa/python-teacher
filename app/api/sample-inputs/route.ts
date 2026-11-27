import { type NextRequest, NextResponse } from "next/server";
import { generateSampleInputs } from "@/lib/langchain/sample-inputs";
import { beginChatTurn, endChatTurn } from "@/lib/ollama-priority";

// Values for the input() calls of the student's program, so "Check" can run it hands-free and review a real result.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.code !== "string") {
    return NextResponse.json({ error: "code is required" }, { status: 400 });
  }
  beginChatTurn();
  try {
    return NextResponse.json({
      inputs: await generateSampleInputs(body.code, typeof body.instructions === "string" ? body.instructions : ""),
    });
  } finally {
    endChatTurn();
  }
}
