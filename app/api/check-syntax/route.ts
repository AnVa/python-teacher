import { type NextRequest, NextResponse } from "next/server";
import { checkPythonSyntax } from "@/lib/python-syntax";

// Syntax-only check of a code snippet (nothing is executed). Used before a model-suggested solution replaces the
// student's editor contents.
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (typeof body?.code !== "string" || body.code.length > 20_000) {
    return NextResponse.json({ error: "The code field is required" }, { status: 400 });
  }
  return NextResponse.json(await checkPythonSyntax(body.code));
}
