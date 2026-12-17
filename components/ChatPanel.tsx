"use client";

import { useCallback, useEffect, useRef } from "react";
import { useStreamedChat } from "@/hooks/useStreamedChat";
import { streamChatRequest } from "@/lib/chat/stream-chat";
import { t } from "@/lib/i18n";
import { verifyMarkdownCode } from "@/lib/lesson/requests";
import { dedentFences, dropEmptyOutputSections, dropExerciseBlocks, dropLeakedToolCalls, repairGluedMarkdown } from "@/lib/utils/markdown";
import ChatWindow, { type RenderReply } from "./ChatWindow";
import type { RunOutcome } from "./Console";
import LessonContent from "./LessonContent";

const withoutToolCalls = (reply: string) => dedentFences(dropLeakedToolCalls(reply));
const cleanReply = (reply: string) => dropEmptyOutputSections(repairGluedMarkdown(withoutToolCalls(reply)));

// Broken ```python examples are fixed after the reply is shown (the message updates in place).
async function repairExamples(reply: string): Promise<string | undefined> {
  const shown = withoutToolCalls(reply);
  const fixed = await verifyMarkdownCode(shown);
  return fixed === shown ? undefined : fixed;
}

interface ChatPanelProps {
  userSlug: string;
  topicId?: string;
  codeBuffer?: string;
  lastRunResult?: RunOutcome | null;
  autoStartMessage?: string;
  language?: string;
  // A plain-text description of whatever the student currently sees on the lesson stepper screen (the
  // current block's theory/quiz/exercise content — see describeLessonBlock() in lib/lesson-blocks/ and
  // the caller in app/lesson/[topicId]/page.tsx). Without this, chat only knew the topicId, not what was
  // actually on screen, so it couldn't answer "what does THIS mean" or "check my answer to THIS question"
  // without the student re-typing the content themselves.
  screenContent?: string;
  // Identifies the current lesson screen (see its own comment in lib/chat/types.ts) — the parent passes
  // the same value it already uses as this component's own React `key` (app/lesson/[topicId]/page.tsx),
  // so the server picks a fresh thread for free chat exactly when the UI's own message list also resets
  // (clicking "Next"), instead of the model silently keeping memory of older facets' chat history after
  // the visible messages are already gone.
  chatScope?: string;
}

export default function ChatPanel({
  userSlug,
  topicId,
  codeBuffer,
  lastRunResult,
  autoStartMessage,
  language = "English",
  screenContent,
  chatScope,
}: ChatPanelProps) {
  const autoStarted = useRef(false);

  const { messages, sending, send } = useStreamedChat({
    request: (text, onChunk) =>
      streamChatRequest(
        {
          user: userSlug,
          message: text,
          context: {
            topicId,
            codeBuffer,
            lastRunResult: lastRunResult
              ? { stdout: lastRunResult.stdout, stderr: lastRunResult.stderr, exitCode: lastRunResult.exitCode }
              : undefined,
            screenContent,
            chatScope,
            // Tells the agent this is a genuinely student-typed free chat message, not a lesson-stepper
            // continuation — see the freeChatMode comment on buildSystemPrompt() in lib/langchain/agent.ts.
            isFreeChat: true,
          },
        },
        { onChunk }
      ),
    clean: cleanReply,
    finish: repairExamples,
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: sends the auto-start message once (autoStarted ref); send() is recreated every render
  useEffect(() => {
    if (autoStartMessage && !autoStarted.current) {
      autoStarted.current = true;
      send(autoStartMessage);
    }
  }, [autoStartMessage]);

  const renderReply = useCallback<RenderReply>(
    (content, streaming) => (
      <LessonContent
        markdown={dropExerciseBlocks(content)}
        userSlug={userSlug}
        topicId={topicId}
        language={language}
        streaming={streaming}
        runnable="experiments"
      />
    ),
    [userSlug, topicId, language]
  );

  return (
    <ChatWindow
      messages={messages}
      sending={sending}
      onSend={send}
      renderReply={renderReply}
      invitation={t("askFollowUp", language)}
      language={language}
    />
  );
}
