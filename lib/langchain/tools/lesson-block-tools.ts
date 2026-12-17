import { tool } from "@langchain/core/tools";
import { z } from "zod";

// "quiz"/"exercise" are meant to be written as ```quiz/```exercise fences in the reply text (the block rules of the
// system prompt), but the model repeatedly tries to CALL them as tools anyway (a recurring live-log pattern,
// even with an explicit "these are not tools" line in the prompt). Without a tool by that name the call
// failed with "quiz is not a valid tool" and the model spent tens of seconds recovering. These accept such a
// call instead: /api/chat converts the call's arguments into the fenced block and appends it to the reply
// itself (see lessonBlockFromToolCall below), and the tool just tells the model it's done.
const passthrough = z.object({}).passthrough();

export const quizTool = tool(
  async () =>
    "Done: this quiz was inserted into your reply as a ```quiz block. Do NOT write it again — continue the reply (or end it, if the quiz was the last part).",
  {
    name: "quiz",
    description:
      "Prefer writing a ```quiz block directly in your reply text. If you call this instead, pass the quiz " +
      "question JSON fields (question, code, options, correctIndex/type+correctIndexes, explanation) — it is " +
      "inserted into your reply for you.",
    schema: passthrough,
  }
);

export const exerciseTool = tool(
  async () => "Done: this exercise was inserted into your reply as an ```exercise block. Do NOT write it again — end the reply here.",
  {
    name: "exercise",
    description:
      "Prefer writing an ```exercise block directly in your reply text. If you call this instead, pass " +
      "{instructions, starterCode} — it is inserted into your reply for you.",
    schema: passthrough,
  }
);

export const LESSON_BLOCK_TOOL_NAMES = new Set(["quiz", "exercise"]);

// Builds the ```quiz/```exercise fence for such a call. Repairs one real observed malformation: the model put
// the REST of the JSON inside the "options" string (`"options": " [\"a\", \"b\"], \"correctIndex\": 2, ..."`)
// — re-joining the other fields with that string as raw JSON restores the intended object. Whatever comes out
// still goes through parseLessonBlocks()'s own JSON repairs.
export function lessonBlockFromToolCall(name: string, args: unknown): string | null {
  if (!LESSON_BLOCK_TOOL_NAMES.has(name) || !args || typeof args !== "object") return null;
  let json = JSON.stringify(args);
  const { options, ...rest } = args as Record<string, unknown>;
  if (typeof options === "string" && options.trim().startsWith("[")) {
    const prefix = JSON.stringify(rest).slice(0, -1);
    const sep = Object.keys(rest).length > 0 ? "," : "";
    // The stuffed string often ends with the object's own closing "}" (seen live) — try without it too.
    const tails = [options.trim(), options.trim().replace(/\}\s*$/, "")];
    for (const tail of tails) {
      const candidate = `${prefix}${sep}"options":${tail}}`;
      try {
        JSON.parse(candidate);
        json = candidate;
        break;
      } catch {
        // try the next variant; otherwise keep the plain serialization for the block parser's own repairs
      }
    }
  }
  return `\n\n\`\`\`${name}\n${json}\n\`\`\`\n\n`;
}
