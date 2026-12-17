import { type NextRequest, NextResponse } from "next/server";
import { readProgress, userSlugValid } from "@/lib/excel";
import { translateTopicHeader } from "@/lib/lesson/topic-i18n";

export async function GET(req: NextRequest) {
  const slug = req.nextUrl.searchParams.get("user");
  const topicId = req.nextUrl.searchParams.get("topic");
  if (!slug || !userSlugValid(slug) || !topicId) {
    return NextResponse.json({ error: "Missing or invalid user/topic parameter" }, { status: 400 });
  }
  try {
    const rows = await readProgress(slug);
    const row = rows.find((r) => r.id === topicId);
    if (!row) return NextResponse.json({ error: "Topic not found" }, { status: 404 });
    const language = req.nextUrl.searchParams.get("language") ?? "English";
    const header = await translateTopicHeader(row, language);
    return NextResponse.json(header);
  } catch {
    return NextResponse.json({ error: "Profile not found" }, { status: 404 });
  }
}
