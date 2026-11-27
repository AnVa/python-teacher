// The aspects a topic must cover/confirm before it can be completed: its stored facet plan ("Facet plan"
// column) when there is one — confirmedAspects/coveredAspects record exactly those titles in the facet-by-
// facet flow — else the curriculum's comma-separated subtopic. Comparing the subtopic's short names ("for")
// against plan titles ("for loops: basic syntax and iteration") could never match: every facet showed as
// missing and the completion gate could never pass (a real case from a live log).
export function topicAspects(subtopic: string, facetPlan: string[]): string[] {
  const plan = facetPlan.map((f) => f.trim()).filter(Boolean);
  if (plan.length > 0) return plan;
  return subtopic
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// Whether a ", "-joined aspect list contains `entry` as a whole item. Facet names can contain ", " themselves
// (e.g. "arithmetic basics (+, -, *, /)"), so the list can't simply be split on commas — the name would be cut apart
// and never found, blocking the topic forever. A plain substring test is wrong too: "int" is inside "print".
export function hasListEntry(list: string, entry: string): boolean {
  const escaped = entry.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|, )${escaped}(?=, |$)`).test(list);
}

// A ", "-joined aspect cell as a list.
export function parseAspectList(text: string): string[] {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// Whether a list of aspects (as read from a ", "-joined cell, so a title that contains ", " is cut into pieces) contains `aspect`.
// Comparing with `list.includes(aspect)` fails for such a title: its pieces are in the list, the title is not. Case-insensitive.
export function hasAspect(list: string[], aspect: string): boolean {
  return hasListEntry(list.join(", ").toLowerCase(), aspect.trim().toLowerCase());
}

// `current` with `added` merged in (order kept, no duplicates, also for a title that contains ", ").
export function mergeAspects(current: string[], added: string[]): string[] {
  const out = [...current];
  for (const raw of added) {
    const aspect = raw.trim();
    if (aspect && !hasAspect(out, aspect)) out.push(aspect);
  }
  return out;
}
