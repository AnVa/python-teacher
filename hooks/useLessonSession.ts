"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { TopicProgress } from "@/lib/excel";
import { clientLog } from "@/lib/logging/client-log";
import { CURRENT_USER_KEY } from "@/lib/utils/storage";

// Who is learning and what the current topic is: the selected profile, its progress rows, the current topic, the
// interface language and the translated header — everything the lesson page needs before it can start a lesson.
export function useLessonSession(topicId: string) {
  const router = useRouter();
  const [userSlug, setUserSlug] = useState<string | null>(null);
  const [allProgress, setAllProgress] = useState<TopicProgress[]>([]);
  const [topic, setTopic] = useState<TopicProgress | null>(null);
  const [topicLoaded, setTopicLoaded] = useState(false);
  // Interface language (lib/i18n.ts), read from the profile's Meta sheet via /api/progress. English until it loads.
  const [language, setLanguage] = useState("English");
  // The topic's title/subtopic translated for the header (lib/lesson/topic-i18n.ts); null → show the English original.
  const [header, setHeader] = useState<{ topic: string; subtopic: string } | null>(null);

  // Next.js reuses this component between /lesson/<A> and /lesson/<B>, so topic-scoped state is reset when the id
  // changes. Done during render (React's "adjust state when a prop changes" pattern): an effect would let one
  // render with the previous topic's stale state slip through.
  const [resetForTopicId, setResetForTopicId] = useState(topicId);
  if (resetForTopicId !== topicId) {
    setResetForTopicId(topicId);
    setTopic(null);
    setTopicLoaded(false);
    setHeader(null);
  }

  // The tab title follows the topic (server metadata can't, the page is a client component).
  useEffect(() => {
    document.title = topic ? `${topic.topic} — Python Teacher` : "Python Teacher";
  }, [topic]);

  // Which profile is selected on this device. localStorage doesn't exist during server rendering, so it has to be
  // read in an effect.
  useEffect(() => {
    const stored = localStorage.getItem(CURRENT_USER_KEY);
    if (!stored) {
      router.replace("/");
      return;
    }
    setUserSlug(stored);
  }, [router]);

  // Remember the topic in the profile's Excel file (Meta sheet), so "Resume learning" reopens it on any device.
  // Best-effort: on failure the home screen falls back to the recommended topic.
  useEffect(() => {
    if (!userSlug) return;
    fetch(`/api/users?user=${encodeURIComponent(userSlug)}&topic=${encodeURIComponent(topicId)}`, { method: "PATCH" }).catch(() => {});
  }, [userSlug, topicId]);

  useEffect(() => {
    if (!userSlug) return;
    fetch(`/api/progress?user=${encodeURIComponent(userSlug)}`)
      .then(async (r) => {
        if (!r.ok) {
          // The profile doesn't exist on disk — not the same as "topic not started"! Treating the error as "no
          // topic" made the page ask the agent to start a lesson that then failed reading the missing file, with the
          // student staring at a spinner. Forget the broken profile and go home.
          const body = await r.json().catch(() => ({}));
          clientLog(`lesson/${topicId}: profile ${userSlug} not found (${body?.error ?? r.status}) — returning to home`, "error");
          localStorage.removeItem(CURRENT_USER_KEY);
          router.replace("/");
          return null;
        }
        return r.json();
      })
      .then((data: { progress: TopicProgress[]; language?: string } | null) => {
        if (!data) return;
        setAllProgress(data.progress ?? []);
        setTopic(data.progress?.find((p) => p.id === topicId) ?? null);
        setTopicLoaded(true);
        if (data.language) setLanguage(data.language);
      });
  }, [userSlug, topicId, router]);

  // Translate the header only for non-English profiles (the API would short-circuit for English anyway).
  useEffect(() => {
    if (!userSlug || !topic || language === "English") return;
    let cancelled = false;
    fetch(
      `/api/topic-header?user=${encodeURIComponent(userSlug)}&topic=${encodeURIComponent(topicId)}&language=${encodeURIComponent(language)}`
    )
      .then((r) => r.json())
      .then((data: { topic?: string; subtopic?: string }) => {
        if (!cancelled && data.topic && data.subtopic) setHeader({ topic: data.topic, subtopic: data.subtopic });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userSlug, topic, topicId, language]);

  return { userSlug, allProgress, topic, topicLoaded, language, header };
}
