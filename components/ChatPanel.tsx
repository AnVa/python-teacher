"use client";

import { memo, useEffect, useRef, useState } from "react";
import { t } from "@/lib/i18n";
import { verifyMarkdownCode } from "@/lib/lesson/requests";
import { streamChatRequest } from "@/lib/stream-chat";
import { dedentFences, dropEmptyOutputSections, dropExerciseBlocks, dropLeakedToolCalls, repairGluedMarkdown } from "@/lib/utils/markdown";
import type { RunOutcome } from "./Console";
import LessonContent from "./LessonContent";
import Spinner from "./Spinner";

interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

interface ChatBubbleProps {
  message: ChatMessage;
  userSlug: string;
  topicId?: string;
  language: string;
  streaming: boolean;
}

// Memoized so that typing in the textarea below (which re-renders ChatPanel on every keystroke via
// setInput) doesn't force already-finalized messages to re-render — without this, a message containing a
// code block would re-run ReactMarkdown/RunnableCodeBlock/Monaco on every keystroke, which visibly
// flickered the code block even though nothing about that message had actually changed.
const ChatBubble = memo(function ChatBubble({ message, userSlug, topicId, language, streaming }: ChatBubbleProps) {
  return (
    <div style={{ alignSelf: message.role === "user" ? "flex-end" : "flex-start", maxWidth: "85%", minWidth: 0 }}>
      {/* chat-bubble: a smaller .lesson-markdown size inside chat (see globals.css) */}
      <div
        className="chat-bubble"
        style={{
          background: message.role === "user" ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--btn-background)",
          border: "1px solid var(--border-color)",
          borderRadius: 8,
          padding: "8px 12px",
        }}
      >
        {message.role === "assistant" ? (
          message.content ? (
            <LessonContent
              markdown={dropExerciseBlocks(message.content)}
              userSlug={userSlug}
              topicId={topicId}
              language={language}
              streaming={streaming}
              runnable="experiments"
            />
          ) : (
            <Spinner />
          )
        ) : (
          <span style={{ whiteSpace: "pre-wrap" }}>{message.content}</span>
        )}
      </div>
    </div>
  );
});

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
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const autoStarted = useRef(false);
  // Whether the message list is scrolled at (or near) the bottom — used to decide whether a new streamed
  // chunk should auto-scroll. Without this, every chunk force-scrolled to the bottom regardless of what
  // the student was doing, making it impossible to scroll up and read earlier text while a reply streams.
  const stickToBottomRef = useRef(true);

  function handleScroll() {
    const el = scrollContainerRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: sends the auto-start message once (autoStarted ref); send() is recreated every render
  useEffect(() => {
    if (autoStartMessage && !autoStarted.current) {
      autoStarted.current = true;
      send(autoStartMessage);
    }
  }, [autoStartMessage]);

  async function send(overrideText?: string) {
    const text = (overrideText ?? input).trim();
    if (!text || sending) return;
    if (!overrideText) {
      setInput("");
      if (textareaRef.current) textareaRef.current.style.height = "auto";
    }
    setMessages((prev) => [...prev, { role: "user", content: text }, { role: "assistant", content: "" }]);
    setSending(true);
    stickToBottomRef.current = true;

    let pendingChunk: string | null = null;
    let frame: number | null = null;
    try {
      const flushChunk = () => {
        frame = null;
        const acc = pendingChunk;
        if (acc === null) return;
        pendingChunk = null;
        setMessages((prev) => {
          const copy = [...prev];
          copy[copy.length - 1] = {
            role: "assistant",
            content: dropEmptyOutputSections(repairGluedMarkdown(dedentFences(dropLeakedToolCalls(acc)))),
          };
          return copy;
        });
        // Jumped to directly, not smoothly: a smooth scroll restarted by every chunk pulled the list back down against the reader's hand.
        const el = scrollContainerRef.current;
        if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight;
      };
      const reply = await streamChatRequest(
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
        {
          // At most one redraw per frame: every chunk re-rendered the whole message (markdown, code highlighting), which made the
          // list stutter and scrolling up hard while a reply streamed in.
          onChunk: (acc) => {
            pendingChunk = acc;
            if (frame === null) frame = requestAnimationFrame(flushChunk);
          },
        }
      );
      if (frame !== null) cancelAnimationFrame(frame);
      flushChunk();
      // Broken ```python examples are fixed after the reply is shown (the message updates in place).
      const fixed = await verifyMarkdownCode(dedentFences(dropLeakedToolCalls(reply)));
      if (fixed !== dedentFences(dropLeakedToolCalls(reply))) {
        setMessages((prev) => {
          const copy = [...prev];
          copy[copy.length - 1] = { role: "assistant", content: dropEmptyOutputSections(repairGluedMarkdown(fixed)) };
          return copy;
        });
      }
    } catch (err) {
      if (frame !== null) cancelAnimationFrame(frame);
      const msg = err instanceof Error ? err.message : "Network error";
      setMessages((prev) => {
        const copy = [...prev];
        copy[copy.length - 1] = { role: "assistant", content: `Error: ${msg}` };
        return copy;
      });
    } finally {
      setSending(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        // The reader scrolling up leaves the bottom at once, without waiting for the position to be measured.
        onWheel={(e) => {
          if (e.deltaY < 0) stickToBottomRef.current = false;
        }}
        onTouchMove={() => {
          stickToBottomRef.current = false;
        }}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: "4px 4px 12px",
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        {messages.length === 0 && <div style={{ color: "var(--muted)", fontSize: 15 }}>{t("askFollowUp", language)}</div>}
        {messages.map((m, i) => (
          <ChatBubble
            key={i}
            message={m}
            userSlug={userSlug}
            topicId={topicId}
            language={language}
            streaming={sending && i === messages.length - 1}
          />
        ))}
        <div ref={bottomRef} />
      </div>
      <div style={{ display: "flex", gap: 8, paddingTop: 8, borderTop: "1px solid var(--border-color)", alignItems: "flex-end" }}>
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
            // Shift+Enter — a regular line break, the textarea's default behavior.
          }}
          rows={1}
          style={{
            flex: 1,
            padding: "8px 10px",
            borderRadius: 6,
            border: "1px solid var(--border-color)",
            background: "var(--background)",
            color: "var(--foreground)",
            resize: "none",
            maxHeight: 140,
            overflowY: "auto",
            font: "inherit",
            lineHeight: 1.4,
          }}
          onInput={(e) => {
            const el = e.currentTarget;
            el.style.height = "auto";
            el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
          }}
        />
        <button
          type="button"
          onClick={() => send()}
          disabled={sending}
          // Fixed height, pinned to the bottom: the textarea grows with the text, the button must not stretch with it.
          style={{ padding: "0 16px", height: 38, borderRadius: 6, flexShrink: 0 }}
        >
          {sending ? <Spinner /> : t("send", language)}
        </button>
      </div>
    </div>
  );
}
