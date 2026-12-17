import { useCallback, useEffect, useRef, useState } from "react";
import { streamChatRequest } from "@/lib/chat/stream-chat";
import { applyReplyChanges, type FileChange, readIfExists, undoChange, writeChange } from "@/lib/experiments/apply-changes";
import { splitReply } from "@/lib/experiments/file-changes";
import type { LastRun } from "@/lib/experiments/types";
import { t } from "@/lib/i18n";
import type { ExperimentFiles } from "./useExperimentFiles";
import { useStreamedChat } from "./useStreamedChat";

const CHAT_URL = "/api/experiments/chat";

export type ExperimentChatState = ReturnType<typeof useExperimentChat>;

interface Params {
  user: string;
  name: string;
  language: string;
  files: ExperimentFiles;
  lastRun: LastRun | undefined;
}

// The chat of an experiment. The changes in a reply are saved as soon as it is finished; `changes` holds them by the index of the message.
export function useExperimentChat({ user, name, language, files, lastRun }: Params) {
  const [changes, setChanges] = useState<Record<number, FileChange[]>>({});
  const editsAtRequest = useRef(new Map<string, number>());
  const closed = useRef<AbortController | null>(null);

  // Closing the window stops the model and keeps an unfinished answer out of the files.
  useEffect(() => {
    const controller = new AbortController();
    closed.current = controller;
    return () => controller.abort();
  }, []);

  const { changeable, editCount, editedPaths } = files;

  const chat = useStreamedChat({
    request: async (message, onChunk, previous) => {
      // The server gives the model the saved files.
      await files.flush();
      editsAtRequest.current = new Map(editedPaths.current);
      return streamChatRequest(
        { user, name, message, openPath: files.open?.path, history: previous, lastRun },
        { url: CHAT_URL, onChunk, signal: closed.current?.signal }
      );
    },
    finish: async (reply, index) => {
      const editedMeanwhile = (path: string) => editCount(path) !== (editsAtRequest.current.get(path) ?? 0);
      const applied = await applyReplyChanges(splitReply(reply), changeable, editedMeanwhile);
      setChanges((prev) => ({ ...prev, [index]: applied }));
      return undefined;
    },
  });

  const replace = useCallback((message: number, position: number, change: FileChange) => {
    setChanges((prev) => ({ ...prev, [message]: prev[message].map((c, i) => (i === position ? change : c)) }));
  }, []);

  const apply = useCallback(
    async (message: number, position: number, change: FileChange) => replace(message, position, await writeChange(changeable, change)),
    [changeable, replace]
  );

  const undo = useCallback(
    async (message: number, position: number, change: FileChange) => {
      const current = await readIfExists(changeable, change.path).catch(() => null);
      const changedSince = current !== null && current !== change.after;
      if (changedSince && !window.confirm(t("confirmUndo", language))) return;
      replace(message, position, await undoChange(changeable, change));
    },
    [changeable, language, replace]
  );

  return { ...chat, changes, apply, undo };
}
