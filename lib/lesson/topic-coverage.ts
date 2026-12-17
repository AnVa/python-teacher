import { shared } from "../utils/shared-state";

// A rough heuristic for "did the agent forget a facet of the topic" — complements
// MIN_ATTEMPTS_FOR_COMPLETED in lib/excel/. That one guarantees a NUMBER of confirmations; this one
// guarantees that every facet declared in scripts/curriculum-data.ts (the subtopic field, comma-separated
// — e.g. "int, float, str, bool, None, dynamic typing") was at least mentioned in the text the agent
// actually showed the student about this topic. This is not a substitute for splitting the topic into
// smaller sub-topics (that wouldn't fix anything — a small model can skip a facet in a topic of any size)
// and not a guarantee of UNDERSTANDING (a mention isn't an explanation), but it catches the blunt case of
// completely skipping a facet, which has been observed in practice (see docs/DECISIONS.md).
//
// Only meaningful when the topic is being taught in English — see the aspectGateApplies check in
// lib/excel/'s updateProgress(): curriculum subtopics are English-only, but the accumulated text scanned
// here is the reply actually shown to the student, which is written in whatever language that student's
// profile is set to (see getUserLanguage()). For any other target language the tokens would never match a
// translated reply, so the gate is skipped entirely for non-English profiles rather than permanently
// blocking topic completion.
//
// The accumulated text lives in process memory — the same persistence class as lesson-state.ts and the
// LangGraph MemorySaver: it survives an F5 reload, not a server restart. That's enough, since the check
// only matters within one still-open topic-teaching session.
const store = shared("topic-coverage", () => new Map<string, string>());

function key(user: string, topicId: string): string {
  return `${user}:${topicId}`;
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/[“”"'`]/g, "");
}

// Word forms vary (e.g. "generic" in the topic vs "generics" in the reply) — comparing token prefixes (a
// rough stand-in for stemming, without pulling in a library) catches a facet being skipped entirely
// without being picky about exact word forms.
function stem(token: string): string {
  return token.length > 5 ? token.slice(0, 5) : token;
}

function tokenStems(text: string): string[] {
  return normalize(text)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3)
    .map(stem);
}

export function recordTopicText(user: string, topicId: string, text: string): void {
  if (!text.trim()) return;
  const k = key(user, topicId);
  // Only the recent part is kept: the text of every reply of a topic used to pile up for as long as the server ran.
  store.set(k, `${store.get(k) ?? ""}\n${text}`.slice(-60000));
}

export function clearTopicCoverage(user: string, topicId: string): void {
  store.delete(key(user, topicId));
}

export interface CoverageResult {
  covered: string[];
  missing: string[];
}

// subtopic is a string like "ternary operator, walrus operator (:=)". An entry counts as covered only if
// ALL of its meaningful tokens (stems) appear in the accumulated text — if one were enough, a generic
// shared word (e.g. "strings" inside "raw strings") would falsely mark an entry covered just because
// strings were mentioned at all, not specifically raw strings (confirmed on a synthetic case: a reply
// that only covered f-strings incorrectly counted "raw strings" as covered via the shared word "strings").
export function checkTopicCoverage(user: string, topicId: string, subtopic: string): CoverageResult {
  const coveredStems = new Set(tokenStems(store.get(key(user, topicId)) ?? ""));
  const aspects = subtopic
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const covered: string[] = [];
  const missing: string[] = [];
  for (const aspect of aspects) {
    const aspectStems = tokenStems(aspect);
    const isCovered = aspectStems.length > 0 && aspectStems.every((s) => coveredStems.has(s));
    (isCovered ? covered : missing).push(aspect);
  }

  return { covered, missing };
}
