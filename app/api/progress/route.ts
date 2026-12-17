import { type NextRequest, NextResponse } from "next/server";
import type { ProgressUpdate } from "@/lib/excel";
import { getCurrentTopicId, getNextTopicId, getUserLanguage, readProgress, updateProgress, userSlugValid } from "@/lib/excel";
import { assessTopic } from "@/lib/langchain/topic-assessment";
import { logEvent } from "@/lib/logging/activity-log";

export async function GET(req: NextRequest) {
  const slug = req.nextUrl.searchParams.get("user");
  if (!slug || !userSlugValid(slug)) {
    return NextResponse.json({ error: "Missing or invalid user parameter" }, { status: 400 });
  }
  try {
    if (req.nextUrl.searchParams.get("next") === "1") {
      const nextTopicId = await getNextTopicId(slug);
      // The topic last open (stored in the Excel file's Meta sheet), if it still exists in the curriculum.
      const current = await getCurrentTopicId(slug);
      const currentTopicId = current && (await readProgress(slug)).some((r) => r.id === current) ? current : null;
      return NextResponse.json({ nextTopicId, currentTopicId });
    }
    const progress = await readProgress(slug);
    // The lesson page's interface is shown in this language (see lib/i18n.ts) — the home page doesn't
    // need it, it has no profile loaded yet.
    const language = await getUserLanguage(slug);
    return NextResponse.json({ progress, language });
  } catch {
    return NextResponse.json({ error: "Profile not found" }, { status: 404 });
  }
}

export async function PATCH(req: NextRequest) {
  const slug = req.nextUrl.searchParams.get("user");
  if (!slug || !userSlugValid(slug)) {
    return NextResponse.json({ error: "Missing or invalid user parameter" }, { status: 400 });
  }
  const body = await req.json().catch(() => null);
  if (!body?.updates || !Array.isArray(body.updates)) {
    return NextResponse.json({ error: "The updates field is required" }, { status: 400 });
  }
  // The end of a topic: the teacher looks at what went wrong in each part before the rules close it (lib/langchain/topic-assessment.ts).
  for (const u of body.updates as { id: string; closeIfReady?: boolean; status?: string; revisit?: unknown }[]) {
    if (u.closeIfReady && !u.status) u.revisit = await assessTopic(slug, u.id);
  }
  // A completed topic is only revised when it is opened again: quiz and exercise results, coverage and the like are not recorded for it (the
  // page already sends none; this is the same rule held on the server). A change of the status itself still goes through.
  const completed = new Set((await readProgress(slug).catch(() => [])).filter((r) => r.status === "completed").map((r) => r.id));
  const updates = (body.updates as ProgressUpdate[]).filter((u) => !completed.has(u.id) || u.status !== undefined);
  await updateProgress(slug, updates);
  const summary = updates.map((u: { id: string; status?: string }) => `${u.id}${u.status ? `→${u.status}` : ""}`).join(", ");
  logEvent(`PATCH /api/progress  user=${slug}  ${summary}`, "success");
  return NextResponse.json({ ok: true });
}
