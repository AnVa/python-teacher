import { getUserLanguage } from "@/lib/excel";
import { buildExperimentMessage, buildExperimentSystemPrompt, type ProgramFile } from "@/lib/langchain/prompts/experiments";
import { createHelperModel, OLLAMA_NUM_CTX } from "@/lib/ollama/config";
import { withoutFileContents } from "./file-changes";
import { listFiles, readExperimentFile } from "./store";
import type { LastRun } from "./types";

export interface ExperimentChatRequest {
  user: string;
  name: string;
  message: string;
  openPath?: string;
  // The conversation so far, oldest first. The browser keeps it: the server holds no state for this chat.
  history?: { role: "user" | "assistant"; content: string }[];
  lastRun?: LastRun;
}

// The model's memory holds the rules, the files, the conversation and the reply, which can be a whole file again: the files get about a third of it
// (a token of code is about three characters).
const FILES_CHAR_BUDGET = OLLAMA_NUM_CTX;
const MAX_REPLY_TOKENS = Math.floor(OLLAMA_NUM_CTX * 0.4);
const HISTORY_MESSAGES = 6;
const HISTORY_MESSAGE_CHARS = 500;
const RUN_OUTPUT_CHARS = 1200;

// The open file first, then the others as long as they fit.
export async function collectFiles(user: string, name: string, openPath?: string): Promise<{ files: ProgramFile[]; otherPaths: string[] }> {
  const paths = (await listFiles(user, name)).filter((e) => e.kind === "file").map((e) => e.path);
  const ordered = [...paths.filter((p) => p === openPath), ...paths.filter((p) => p !== openPath)];
  const files: ProgramFile[] = [];
  const otherPaths: string[] = [];
  let room = FILES_CHAR_BUDGET;
  for (const path of ordered) {
    const content = await readExperimentFile(user, name, path).catch(() => null); // a picture or something too large
    const fits = content !== null && content.length <= room;
    if (content === null || (!fits && path !== openPath)) {
      otherPaths.push(path);
      continue;
    }
    files.push({ path, content: content.slice(0, room), cut: !fits });
    room -= Math.min(room, content.length);
  }
  return { files, otherPaths };
}

// The end of an output is what matters: the error is there.
const tail = (text: string) => (text.length > RUN_OUTPUT_CHARS ? `…${text.slice(-RUN_OUTPUT_CHARS)}` : text);

async function buildMessages(request: ExperimentChatRequest) {
  const { user, name, message, openPath, history = [], lastRun } = request;
  const language = await getUserLanguage(user);
  const program = await collectFiles(user, name, openPath);
  const run = lastRun && { ...lastRun, stdout: tail(lastRun.stdout), stderr: tail(lastRun.stderr) };
  return [
    { role: "system" as const, content: buildExperimentSystemPrompt(language) },
    ...history.slice(-HISTORY_MESSAGES).map(({ role, content }) => ({
      role,
      content: withoutFileContents(content).slice(0, HISTORY_MESSAGE_CHARS),
    })),
    { role: "user" as const, content: buildExperimentMessage({ experiment: name, ...program, openPath, lastRun: run, message }) },
  ];
}

// The reply, piece by piece.
export async function* streamExperimentReply(request: ExperimentChatRequest, signal: AbortSignal): AsyncGenerator<string> {
  const messages = await buildMessages(request);
  const model = createHelperModel("experiment chat", { maxTokens: MAX_REPLY_TOKENS });
  for await (const chunk of await model.stream(messages, { signal })) {
    if (typeof chunk.content === "string" && chunk.content) yield chunk.content;
  }
}
