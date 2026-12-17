"use client";

import { useCallback } from "react";
import ChatWindow, { type RenderReply } from "@/components/ChatWindow";
import LessonContent from "@/components/LessonContent";
import type { ExperimentChatState } from "@/hooks/useExperimentChat";
import { splitReply } from "@/lib/experiments/file-changes";
import { t } from "@/lib/i18n";
import FileChangeCard from "./FileChangeCard";

interface Props {
  chat: ExperimentChatState;
  language: string;
}

// The chat beside the code: it sees the files and the last run, and changes the files when asked to.
export default function ExperimentChat({ chat, language }: Props) {
  const { messages, sending, send, changes, apply, undo } = chat;

  const renderReply = useCallback<RenderReply>(
    (content, streaming, index) => {
      let position = -1;
      return splitReply(content).map((part, i) => {
        if (part.kind === "text") {
          return <LessonContent key={i} markdown={part.markdown} language={language} streaming={streaming} runnable={false} />;
        }
        position += 1;
        const at = position;
        return (
          <FileChangeCard
            key={i}
            path={part.path}
            change={changes[index]?.[at]}
            language={language}
            onUndo={(change) => undo(index, at, change)}
            onApply={(change) => apply(index, at, change)}
          />
        );
      });
    },
    [language, changes, apply, undo]
  );

  return (
    <ChatWindow
      messages={messages}
      sending={sending}
      onSend={send}
      renderReply={renderReply}
      invitation={t("experimentChatHint", language)}
      language={language}
      wideReplies
    />
  );
}
