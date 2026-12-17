"use client";

import { useEffect, useState } from "react";
import ChatPanel from "@/components/ChatPanel";
import CornerLabel from "@/components/CornerLabel";
import Drawer from "@/components/Drawer";
import Experiments from "@/components/experiments/Experiments";
import Spinner from "@/components/Spinner";
import TerminalPanel from "@/components/TerminalPanel";
import TopicTree from "@/components/TopicTree";
import type { TopicProgress } from "@/lib/excel";
import { t } from "@/lib/i18n";

interface Props {
  userSlug: string;
  topicId: string;
  language: string;
  allProgress: TopicProgress[];
  // Plain-text description of what is on screen, for the chat ("explain this").
  screenContent: string;
  // Changes when the student moves to another step; the chat starts a clean history for it.
  chatScope: string;
  // What is currently typed in the exercise editor (empty on other steps): the chat can then answer about it.
  codeBuffer?: string;
}

const TERMINAL_OPEN_KEY = "python-teacher:terminalOpen";

// The floating buttons (terminal, all topics, chat) and the drawers they open. Kept apart from the lesson itself:
// none of this depends on the lesson's state, only on which drawer is open.
export default function LessonChrome({ userSlug, topicId, language, allProgress, screenContent, chatScope, codeBuffer }: Props) {
  const [topicsOpen, setTopicsOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [terminalOpen, setTerminalOpenState] = useState(false);

  // The terminal stays open across a page refresh: its state is remembered in the browser (read after mount, so the
  // server-rendered page and the first client render match). Its content comes back by itself — the log stream
  // replays the whole history on connect.
  useEffect(() => {
    try {
      if (localStorage.getItem(TERMINAL_OPEN_KEY) === "1") setTerminalOpenState(true);
    } catch {
      // storage blocked — the terminal just starts closed
    }
  }, []);

  function setTerminalOpen(open: boolean) {
    setTerminalOpenState(open);
    try {
      localStorage.setItem(TERMINAL_OPEN_KEY, open ? "1" : "0");
    } catch {
      // not remembering is harmless
    }
  }

  return (
    <>
      {/* Floating, fixed-position buttons: they are not part of the page grid, so the title stays genuinely centred.
          "All topics" sits next to the theme toggle (a 36px circle at left:12/bottom:12, mounted in app/layout.tsx). */}
      <div className="pt-corner-buttons">
        <button type="button" onClick={() => setTopicsOpen(true)} className="pt-floating">
          <CornerLabel text={t("allTopicsButton", language)} />
        </button>
        <Experiments userSlug={userSlug} language={language} />
      </div>

      <button
        type="button"
        onClick={() => setTerminalOpen(true)}
        title="Terminal: a technical debugging panel"
        style={{
          position: "fixed",
          left: 12,
          top: 12,
          padding: "3px 8px",
          borderRadius: 4,
          background: "transparent",
          border: "1px solid transparent",
          boxShadow: "none",
          zIndex: 40,
          fontSize: 12,
          color: "var(--muted)",
          opacity: 0.5,
        }}
      >
        🖥 terminal
      </button>

      <button
        type="button"
        onClick={() => setChatOpen(true)}
        className="pt-floating"
        style={{
          position: "fixed",
          right: 24,
          bottom: 24,
          padding: "14px 20px",
          borderRadius: 999,
          boxShadow: "0 4px 16px rgba(0,0,0,0.3)",
          zIndex: 40,
          fontSize: 16,
        }}
      >
        💬 Chat
      </button>

      {/* Always mounted and merely hidden when closed, so the chat keeps its message history while the student reads
          the lesson underneath. It clears only when the student moves to another step (the `key`). */}
      <Drawer
        title={t("chatDrawerTitle", language)}
        closeLabel={t("close", language)}
        onClose={() => setChatOpen(false)}
        overlay={false}
        width="min(600px, 92vw)"
        resizeKey="chat"
        hidden={!chatOpen}
      >
        <ChatPanel
          key={chatScope}
          userSlug={userSlug}
          topicId={topicId}
          language={language}
          screenContent={screenContent}
          chatScope={chatScope}
          codeBuffer={codeBuffer}
        />
      </Drawer>

      {terminalOpen && (
        <Drawer
          title={t("terminalDrawerTitle", language)}
          closeLabel={t("close", language)}
          onClose={() => setTerminalOpen(false)}
          width="min(560px, 92vw)"
          resizeKey="terminal"
          side="left"
          overlay={false}
        >
          <TerminalPanel />
        </Drawer>
      )}

      {topicsOpen && (
        <Drawer
          title={t("allTopicsDrawerTitle", language)}
          closeLabel={t("close", language)}
          onClose={() => setTopicsOpen(false)}
          width="min(420px, 90vw)"
          side="left"
        >
          <div style={{ overflowY: "auto" }}>
            {allProgress.length > 0 ? <TopicTree progress={allProgress} language={language} /> : <Spinner label={t("loading", language)} />}
          </div>
        </Drawer>
      )}
    </>
  );
}
