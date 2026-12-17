"use client";

import { useEffect, useRef, useState } from "react";

interface LogEntry {
  id: number;
  timestamp: string;
  level: "info" | "success" | "error";
  message: string;
}

// Theme-aware (see --terminal-* / --log-* in app/globals.css): the panel was a hard-coded dark box, which read
// as an odd black slab on the light theme.
const LEVEL_COLOR: Record<LogEntry["level"], string> = {
  info: "var(--terminal-fg)",
  success: "var(--log-success)",
  error: "var(--log-error)",
};

// Streamed model output is logged per delta (see app/api/chat/route.ts): reasoning as "  🧠 [tag] text", the reply as
// "  ✍ [tag] text". Consecutive deltas of the SAME stream and request are shown as one flowing block — joined
// without separators, since the deltas are raw token pieces — so the Terminal reads like the reply being typed.
// The underlying log entries (ids, timestamps) are untouched.
const STREAMS = [
  { prefix: "  🧠 ", icon: "🧠" },
  { prefix: "  ✍ ", icon: "✍" },
];
const TAG_RE = /^\[([^\]]+)\] /;

interface DisplayGroup {
  key: string;
  timestamp: string;
  level: LogEntry["level"];
  text: string;
  streamKey: string | null; // null — an ordinary line
}

function groupEntries(entries: LogEntry[]): DisplayGroup[] {
  const groups: DisplayGroup[] = [];
  for (const e of entries) {
    const stream = STREAMS.find((st) => e.message.startsWith(st.prefix));
    const last = groups[groups.length - 1];
    if (!stream) {
      groups.push({ key: String(e.id), timestamp: e.timestamp, level: e.level, text: e.message, streamKey: null });
      continue;
    }
    let chunk = e.message.slice(stream.prefix.length);
    const m = chunk.match(TAG_RE);
    const tag = m ? m[1] : "";
    if (m) chunk = chunk.slice(m[0].length);
    const streamKey = `${stream.icon}|${tag}`;
    if (last?.streamKey === streamKey) {
      last.text += chunk;
    } else {
      groups.push({
        key: String(e.id),
        timestamp: e.timestamp,
        level: e.level,
        text: `${stream.icon} ${tag ? `[${tag}] ` : ""}${chunk}`,
        streamKey,
      });
    }
  }
  return groups;
}

export default function TerminalPanel() {
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  // Whether the log is scrolled at (or near) the bottom — same pattern as ChatPanel.tsx's own
  // stickToBottomRef. Without this, every new log line (and this panel can get a LOT of them, e.g. one per
  // REASONING_FLUSH_CHARS while the model is thinking) force-scrolled to the bottom regardless of what the
  // user was doing, making it impossible to scroll up and read earlier lines without the view jumping back
  // down on the next entry.
  const stickToBottomRef = useRef(true);

  // Scroll events arrive a frame after the scroll itself — by then new log lines (the whole history arrives as
  // a burst when the panel opens) may already have grown the content, which made the position look "scrolled
  // up" and switched following off. So following is only switched off by the student's own scrolling (wheel,
  // touch, scrollbar drag), never by a scroll event the app itself caused.
  const userScrollingRef = useRef(false);
  const userScrollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function markUserScrolling() {
    userScrollingRef.current = true;
    if (userScrollTimerRef.current) clearTimeout(userScrollTimerRef.current);
    userScrollTimerRef.current = setTimeout(() => (userScrollingRef.current = false), 300);
  }

  function handleScroll() {
    const el = scrollContainerRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
    if (nearBottom) stickToBottomRef.current = true;
    else if (userScrollingRef.current) stickToBottomRef.current = false;
  }

  useEffect(() => {
    const source = new EventSource("/api/logs/stream");
    // Every connection starts with the whole history, a reconnection (the server restarted, the computer slept) too: without this the
    // log would be shown twice.
    source.onopen = () => setEntries([]);
    source.onmessage = (event) => {
      try {
        const entry = JSON.parse(event.data) as LogEntry;
        setEntries((prev) => [...prev.slice(-9999), entry]);
      } catch {
        // ignore malformed events
      }
    };
    source.addEventListener("clear", () => {
      setEntries([]);
      stickToBottomRef.current = true;
    });
    return () => source.close();
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the log changes: `entries` is the trigger
  useEffect(() => {
    // Scroll the panel itself: scrollIntoView also scrolls the page, which made it jump on every streamed token.
    const el = scrollContainerRef.current;
    if (!stickToBottomRef.current || !el) return;
    el.scrollTop = el.scrollHeight;
    // Opening the drawer mounts this panel with the whole history at once, before the container has its final
    // height — scroll again after layout so it lands on the very bottom.
    const frame = requestAnimationFrame(() => {
      if (stickToBottomRef.current) el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [entries]);

  function handleClear() {
    setEntries([]);
    stickToBottomRef.current = true;
    fetch("/api/logs/clear", { method: "POST" }).catch(() => {});
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", gap: 8 }}>
      <button type="button" onClick={handleClear} style={{ alignSelf: "flex-start", padding: "2px 6px", fontSize: 11 }}>
        🗑 Clear log
      </button>
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        onWheel={markUserScrolling}
        onTouchMove={markUserScrolling}
        onPointerDown={markUserScrolling}
        style={{
          background: "var(--terminal-bg)",
          color: "var(--terminal-fg)",
          fontFamily: "monospace",
          fontSize: 11,
          lineHeight: 1.4,
          flex: 1,
          minHeight: 0,
          minWidth: 0,
          overflowY: "auto",
          // Long unbroken tokens (tool-call JSON, URLs, file paths) used to push lines past the panel width;
          // they now wrap inside the line instead, so there's never a horizontal scrollbar.
          overflowX: "hidden",
          padding: 12,
          borderRadius: 8,
          border: "1px solid var(--border-color)",
        }}
      >
        {entries.length === 0 && <div style={{ color: "var(--terminal-dim)" }}>Waiting for activity...</div>}
        {groupEntries(entries).map((g) => (
          <div key={g.key} style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", color: LEVEL_COLOR[g.level], marginBottom: 2 }}>
            <span style={{ color: "var(--terminal-dim)" }}>{new Date(g.timestamp).toLocaleTimeString("en-US")}</span> {g.text}
          </div>
        ))}
      </div>
    </div>
  );
}
