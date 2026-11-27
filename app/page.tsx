"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Spinner from "@/components/Spinner";
import { CURRENT_USER_KEY } from "@/lib/utils/storage";

// The select shows short ISO codes (en/es/ru), but the full name is what's actually stored/sent to the
// backend — lib/langchain/agent.ts interpolates it straight into a sentence ("write everything in
// ${language}"), where "English" reads naturally and "en" would not.
const LANGUAGES: { code: string; name: string }[] = [
  { code: "en", name: "English" },
  { code: "es", name: "Spanish" },
  { code: "ru", name: "Russian" },
];

interface UserProfile {
  slug: string;
  name: string;
  createdAt: string;
  lastSessionAt: string;
}

function formatLastSession(iso: string): string {
  if (!iso) return "never started";
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diffMs / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} d ago`;
  return new Date(iso).toLocaleDateString("en-US");
}

export default function Home() {
  const router = useRouter();
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newLanguage, setNewLanguage] = useState(LANGUAGES[0].name);
  const [error, setError] = useState<string | null>(null);
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [modelProblem, setModelProblem] = useState<string | null>(null);

  // Start loading the tutor model into Ollama's memory while the student is still picking a profile —
  // after an idle period Ollama unloads it, and reloading takes tens of seconds (see /api/model-status).
  useEffect(() => {
    fetch("/api/model-status", { method: "POST" })
      .then((r) => r.json())
      .then((data: { problem?: string | null }) => setModelProblem(data.problem ?? null))
      .catch(() => {});
  }, []);

  // The profile list for the picker; `loading` is cleared even on failure so the page never spins forever.
  useEffect(() => {
    fetch("/api/users")
      .then((r) => r.json())
      .then((data: { users: UserProfile[] }) => {
        setUsers(data.users ?? []);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  // Opens the profile: remembers it in the browser, stamps the last session in Excel (fire-and-forget — a failure must
  // not block the student), then goes to the topic they left or the recommended next one.
  async function continueLearning(slug: string) {
    setError(null);
    setBusySlug(slug);
    localStorage.setItem(CURRENT_USER_KEY, slug);
    fetch(`/api/users?user=${encodeURIComponent(slug)}`, { method: "PATCH" }).catch(() => {});
    try {
      const res = await fetch(`/api/progress?user=${encodeURIComponent(slug)}&next=1`);
      const data = await res.json();
      // The topic last open (stored in the profile's Excel file) wins; otherwise the recommended next one.
      const target = data.currentTopicId ?? data.nextTopicId;
      if (target) {
        router.push(`/lesson/${target}`);
      } else {
        setError("Could not determine the next topic — the whole plan may already be complete.");
        setBusySlug(null);
      }
    } catch {
      setError("Could not load the profile's progress");
      setBusySlug(null);
    }
  }

  // Creates a profile through the API (which derives the slug and builds the Excel file) and then opens it.
  async function createUser() {
    const name = newName.trim();
    if (!name) return;
    setError(null);
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, language: newLanguage }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Error creating profile");
      return;
    }
    setNewName("");
    setCreating(false);
    await continueLearning(data.slug);
  }

  if (loading)
    return (
      <main style={{ padding: 32, display: "flex", justifyContent: "center", marginTop: 80 }}>
        <Spinner label="Loading..." />
      </main>
    );

  return (
    <main style={{ padding: 32, width: "100%", maxWidth: 560, margin: "48px auto" }}>
      <div className="pt-fade-in" style={{ textAlign: "center", marginBottom: 32 }}>
        <div style={{ fontSize: 40, marginBottom: 4 }}>🐍</div>
        <h1 style={{ fontSize: 34, fontWeight: 800, margin: 0, letterSpacing: "-0.02em", color: "var(--accent)" }}>Python Teacher</h1>
        <p style={{ color: "var(--foreground)", opacity: 0.6, marginTop: 6, fontSize: 15 }}>
          A personal AI tutor for Python and its ecosystem
        </p>
      </div>

      {modelProblem && (
        <div
          role="alert"
          className="pt-card"
          style={{ padding: 16, marginBottom: 16, borderColor: "var(--accent)", overflowWrap: "anywhere" }}
        >
          {modelProblem}
        </div>
      )}

      <div className="pt-card pt-fade-in" style={{ padding: 24, animationDelay: "0.08s" }}>
        {users.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginBottom: 20 }}>
            {users.map((u, i) => (
              <button
                type="button"
                key={u.slug}
                className="pt-card pt-card-hover"
                onClick={() => continueLearning(u.slug)}
                disabled={busySlug !== null}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 14,
                  padding: "12px 16px",
                  textAlign: "left",
                  color: "inherit",
                  cursor: busySlug ? "default" : "pointer",
                  animation: `pt-fade-up 0.4s ease both`,
                  animationDelay: `${0.12 + i * 0.05}s`,
                }}
              >
                <div
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: "50%",
                    flexShrink: 0,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontWeight: 700,
                    fontSize: 16,
                    color: "var(--accent-foreground)",
                    background: "var(--accent)",
                  }}
                >
                  {u.name.trim().charAt(0).toUpperCase() || "?"}
                </div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flex: 1, minWidth: 0 }}>
                  <span style={{ fontWeight: 600 }}>{u.name}</span>
                  <span style={{ color: "var(--foreground)", opacity: 0.55, fontSize: 13, flexShrink: 0 }}>
                    {busySlug === u.slug ? <Spinner label="Opening..." /> : formatLastSession(u.lastSessionAt)}
                  </span>
                </div>
              </button>
            ))}
          </div>
        )}

        {users.length === 0 && (
          <p style={{ color: "var(--foreground)", opacity: 0.6, marginBottom: 20 }}>No profiles yet — create the first one.</p>
        )}

        {!creating && (
          <button
            type="button"
            className="pt-btn-primary"
            onClick={() => setCreating(true)}
            style={{ padding: "10px 16px", width: "100%" }}
          >
            + Create a new student
          </button>
        )}

        {creating && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                // biome-ignore lint/a11y/noAutofocus: the field was just opened by the student's click; typing the name is the only thing to do
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && createUser()}
                placeholder="New student's name"
                style={{
                  flex: 1,
                  padding: 10,
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--border-color)",
                  background: "transparent",
                  color: "inherit",
                }}
              />
              <select
                value={newLanguage}
                onChange={(e) => setNewLanguage(e.target.value)}
                title="Language the tutor will teach in"
                style={{
                  padding: 10,
                  borderRadius: "var(--radius-sm)",
                  border: "1px solid var(--border-color)",
                  backgroundColor: "transparent",
                  color: "inherit",
                }}
              >
                {LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.name}>
                    {lang.code}
                  </option>
                ))}
              </select>
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <button type="button" className="pt-btn-primary" onClick={createUser} style={{ padding: "10px 16px", flex: 1 }}>
                Create
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreating(false);
                  setNewName("");
                  setError(null);
                }}
                style={{ padding: "10px 16px" }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {error && <p style={{ color: "#dc2626", marginTop: 12 }}>{error}</p>}
      </div>
    </main>
  );
}
