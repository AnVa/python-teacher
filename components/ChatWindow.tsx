"use client";

import { memo, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { ChatMessage } from "@/hooks/useStreamedChat";
import { t } from "@/lib/i18n";
import Spinner from "./Spinner";

export type RenderReply = (content: string, streaming: boolean, index: number) => ReactNode;

interface ChatBubbleProps {
  message: ChatMessage;
  index: number;
  streaming: boolean;
  renderReply: RenderReply;
  wide: boolean;
}

// Memoized so that typing in the textarea below (which re-renders the window on every keystroke) doesn't force already-finalized messages to
// re-render — without this, a message containing a code block would re-run ReactMarkdown/RunnableCodeBlock/Monaco on every keystroke, which
// visibly flickered the code block even though nothing about that message had actually changed. `renderReply` must therefore be stable.
const ChatBubble = memo(function ChatBubble({ message, index, streaming, renderReply, wide }: ChatBubbleProps) {
  const own = message.role === "user";
  return (
    <div style={{ alignSelf: own ? "flex-end" : "flex-start", maxWidth: wide ? "100%" : "85%", minWidth: 0 }}>
      {/* chat-bubble: a smaller .lesson-markdown size inside chat (see globals.css) */}
      <div
        className="chat-bubble"
        style={{
          background: own ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "var(--btn-background)",
          border: "1px solid var(--border-color)",
          borderRadius: 8,
          padding: "8px 12px",
        }}
      >
        {own ? (
          <span style={{ whiteSpace: "pre-wrap" }}>{message.content}</span>
        ) : message.content ? (
          renderReply(message.content, streaming, index)
        ) : (
          <Spinner />
        )}
      </div>
    </div>
  );
});

interface ChatWindowProps {
  messages: ChatMessage[];
  sending: boolean;
  onSend: (text: string) => void;
  renderReply: RenderReply;
  // Shown while there are no messages.
  invitation: string;
  language: string;
  // Replies take the whole width: for a narrow pane where they contain code.
  wideReplies?: boolean;
}

const MAX_INPUT_HEIGHT = 140;
// Closer to the bottom than this counts as "at the bottom".
const BOTTOM_DISTANCE = 48;

// The list of messages with the input line under it.
export default function ChatWindow({ messages, sending, onSend, renderReply, invitation, language, wideReplies = false }: ChatWindowProps) {
  const [input, setInput] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  // Whether the message list is scrolled at (or near) the bottom — used to decide whether a new streamed chunk should auto-scroll. Without this,
  // every chunk force-scrolled to the bottom regardless of what the student was doing, making it impossible to read earlier text meanwhile.
  const stickToBottomRef = useRef(true);

  function handleScroll() {
    const el = listRef.current;
    if (el) stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_DISTANCE;
  }

  // Jumped to directly, not smoothly: a smooth scroll restarted by every chunk pulled the list back down against the reader's hand.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the messages change: `messages` is the trigger
  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stickToBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  function submit() {
    const text = input.trim();
    if (!text || sending) return;
    setInput("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    stickToBottomRef.current = true;
    onSend(text);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
      <div
        ref={listRef}
        onScroll={handleScroll}
        // The reader scrolling up leaves the bottom at once, without waiting for the position to be measured.
        onWheel={(e) => {
          if (e.deltaY < 0) stickToBottomRef.current = false;
        }}
        onTouchMove={() => {
          stickToBottomRef.current = false;
        }}
        style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "4px 4px 12px", display: "flex", flexDirection: "column", gap: 10 }}
      >
        {messages.length === 0 && <div style={{ color: "var(--muted)", fontSize: 15 }}>{invitation}</div>}
        {messages.map((m, i) => (
          <ChatBubble
            key={i}
            index={i}
            message={m}
            streaming={sending && i === messages.length - 1}
            renderReply={renderReply}
            wide={wideReplies && m.role === "assistant"}
          />
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, paddingTop: 8, borderTop: "1px solid var(--border-color)", alignItems: "flex-end" }}>
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              submit();
            }
            // Shift+Enter — a regular line break, the textarea's default behavior.
          }}
          rows={1}
          style={{
            flex: 1,
            minWidth: 0,
            padding: "8px 10px",
            borderRadius: 6,
            border: "1px solid var(--border-color)",
            background: "var(--background)",
            color: "var(--foreground)",
            resize: "none",
            maxHeight: MAX_INPUT_HEIGHT,
            overflowY: "auto",
            font: "inherit",
            lineHeight: 1.4,
          }}
          onInput={(e) => {
            const el = e.currentTarget;
            el.style.height = "auto";
            el.style.height = `${Math.min(el.scrollHeight, MAX_INPUT_HEIGHT)}px`;
          }}
        />
        <button
          type="button"
          onClick={submit}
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
