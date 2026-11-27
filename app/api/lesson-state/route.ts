import { type NextRequest, NextResponse } from "next/server";
import { userSlugValid } from "@/lib/excel";
import type { LessonBlock } from "@/lib/lesson-blocks";
import { getLessonState, lessonStateKey, saveLessonState } from "@/lib/lesson-state";

export async function GET(req: NextRequest) {
  const user = req.nextUrl.searchParams.get("user");
  const topic = req.nextUrl.searchParams.get("topic");
  if (!user || !userSlugValid(user) || !topic) {
    return NextResponse.json({ error: "Invalid user/topic parameters" }, { status: 400 });
  }
  const state = getLessonState(lessonStateKey(user, topic));
  return NextResponse.json({ state });
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const user = body?.user;
  const topic = body?.topic;
  const blocks = body?.blocks;
  const blockIndex = body?.blockIndex;
  if (
    typeof user !== "string" ||
    !userSlugValid(user) ||
    typeof topic !== "string" ||
    !Array.isArray(blocks) ||
    typeof blockIndex !== "number"
  ) {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }
  // plan/planIndex — the facet-by-facet teaching plan (see lib/langchain/topic-plan.ts), optional: omitted
  // by call sites that don't track it (e.g. a plain state resave) — saveLessonState() preserves whatever
  // was already cached for this key when these are omitted, so it's safe to leave them out.
  const plan = Array.isArray(body?.plan) ? (body.plan as string[]) : undefined;
  const planIndex = typeof body?.planIndex === "number" ? (body.planIndex as number) : undefined;
  saveLessonState(
    lessonStateKey(user, topic),
    blocks as LessonBlock[],
    blockIndex,
    plan && planIndex !== undefined ? { plan, planIndex } : undefined
  );
  return NextResponse.json({ ok: true });
}
