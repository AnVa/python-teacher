import { buildTopicTranslationPrompt } from "@/lib/langchain/prompts/topic";
import { createHelperModel } from "@/lib/ollama/config";
import { shared } from "../utils/shared-state";

// Translates a topic's display title/subtopic into the student's language, on demand, for the header
// shown on the lesson page (e.g. "Variables and data types" / "int, float, str, bool, None, dynamic
// typing"). Deliberately scoped small: only the CURRENTLY OPEN topic gets translated, not the whole
// curriculum (translating all 142 topics into every language up front, or on every "All topics" drawer
// open, would mean over a hundred extra Ollama calls — the "All topics" list stays in English for now).
// Uses a plain, tool-free Ollama call (not the tutoring agent) since this is a mechanical translation
// task, not a teaching one. Cached in process memory, keyed by topic id + language, since the source
// text never changes at runtime (it comes from scripts/curriculum-data.ts).

const cache = shared("topic-headers", () => new Map<string, { topic: string; subtopic: string }>());

export interface TranslatableTopic {
  id: string;
  topic: string;
  subtopic: string;
}

export async function translateTopicHeader(row: TranslatableTopic, language: string): Promise<{ topic: string; subtopic: string }> {
  if (language === "English" || !language) return { topic: row.topic, subtopic: row.subtopic };

  const key = `${row.id}:${language}`;
  const cached = cache.get(key);
  if (cached) return cached;

  try {
    const model = createHelperModel("topic translation");
    const res = await model.invoke([
      {
        role: "user",
        content: buildTopicTranslationPrompt(language, row),
      },
    ]);
    const raw = String(res.content).trim();
    const match = raw.match(/\{[\s\S]*\}/);
    const parsed = JSON.parse(match ? match[0] : raw) as { topic?: string; subtopic?: string };
    const result = {
      topic: typeof parsed.topic === "string" && parsed.topic ? parsed.topic : row.topic,
      subtopic: typeof parsed.subtopic === "string" && parsed.subtopic ? parsed.subtopic : row.subtopic,
    };
    cache.set(key, result);
    return result;
  } catch {
    // Translation is a nice-to-have for the header — never block the lesson on it.
    return { topic: row.topic, subtopic: row.subtopic };
  }
}
