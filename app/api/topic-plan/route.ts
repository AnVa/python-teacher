import { type NextRequest, NextResponse } from "next/server";
import { readProgress, userSlugValid } from "@/lib/excel";
import { getOrCreateFacetPlan } from "@/lib/langchain/topic-plan";

// Returns the topic's facet-by-facet teaching plan, stored in the student's Excel row ("Facet plan" column)
// and computed on first use — see getOrCreateFacetPlan(). Returns ONLY the plan, no resume position: the
// lesson page derives that from Excel too (the first plan facet not in confirmedAspects). Never from
// coveredAspects — that's filled by a deliberately loose token-stem heuristic for non-facet replies (see
// lib/lesson/topic-coverage.ts) and once marked all five facets of a topic "covered" after only the first was taught.
export async function GET(req: NextRequest) {
  const user = req.nextUrl.searchParams.get("user");
  const topicId = req.nextUrl.searchParams.get("topic");
  if (!user || !userSlugValid(user) || !topicId) {
    return NextResponse.json({ error: "Invalid user/topic parameters" }, { status: 400 });
  }

  const rows = await readProgress(user).catch(() => []);
  const row = rows.find((r) => r.id === topicId);
  if (!row) {
    // A topic not in this user's own plan yet — no
    // facet-by-facet data to offer; the caller falls back to the old whole-topic flow.
    return NextResponse.json({ plan: [] });
  }

  const plan = await getOrCreateFacetPlan(user, row);
  return NextResponse.json({ plan });
}
