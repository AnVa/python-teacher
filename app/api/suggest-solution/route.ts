import { type NextRequest, NextResponse } from "next/server";
import { suggestSolution } from "@/lib/langchain/exercise-solution";
import { beginChatTurn, endChatTurn } from "@/lib/ollama/priority";

// "Suggest a solution": a solution that was run and checked against the task, or null. It changes nothing in the progress.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.instructions !== "string") {
    return NextResponse.json({ error: "instructions are required" }, { status: 400 });
  }
  const starterCode = typeof body.starterCode === "string" ? body.starterCode : undefined;
  beginChatTurn();
  try {
    return NextResponse.json({ solution: await suggestSolution({ instructions: body.instructions, starterCode }) });
  } finally {
    endChatTurn();
  }
}
