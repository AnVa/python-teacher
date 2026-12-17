"use client";

import { useEffect, useState } from "react";
import type { UpdateStatus } from "@/lib/update/git-update";

const RESTART_MESSAGE = "The app was updated. Restart the server: press Ctrl+C in its terminal and start it again.";

// Two arrows chasing each other; they turn while the update runs.
function UpdateIcon({ spinning }: { spinning: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      style={spinning ? { animation: "pt-spin 1s linear infinite" } : undefined}
    >
      <path d="M3 12a9 9 0 0 1 15.3-6.4L21 8" />
      <path d="M21 3v5h-5" />
      <path d="M21 12a9 9 0 0 1-15.3 6.4L3 16" />
      <path d="M3 21v-5h5" />
    </svg>
  );
}

// Top right on every page (mounted once in app/layout.tsx), only when the app's repository has a newer version. In English like the other floating
// buttons: the home page has no language yet.
export default function UpdateButton() {
  const [status, setStatus] = useState<UpdateStatus>("none");
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    fetch("/api/update")
      .then((r) => r.json())
      .then((data: { status?: UpdateStatus }) => setStatus(data.status ?? "none"))
      .catch(() => {});
  }, []);

  async function update() {
    setUpdating(true);
    try {
      const res = await fetch("/api/update", { method: "POST" });
      const data: { error?: string } = await res.json();
      if (!res.ok) throw new Error(data.error);
      setStatus("restart-needed");
      window.alert(RESTART_MESSAGE);
    } catch (err) {
      window.alert(`The update did not work.\n\n${err instanceof Error ? err.message : ""}`);
    } finally {
      setUpdating(false);
    }
  }

  if (status === "none") return null;
  const restart = status === "restart-needed";
  return (
    <button
      type="button"
      className="pt-btn-primary pt-fade-in"
      onClick={restart ? () => window.alert(RESTART_MESSAGE) : update}
      disabled={updating}
      title={restart ? RESTART_MESSAGE : "A new version of the app is available"}
      style={{
        position: "fixed",
        right: 12,
        top: 12,
        display: "flex",
        alignItems: "center",
        gap: 7,
        padding: "7px 14px 7px 11px",
        borderRadius: 999,
        fontSize: 13,
        fontWeight: 600,
        zIndex: 40,
        boxShadow: "var(--card-shadow)",
      }}
    >
      <UpdateIcon spinning={updating} />
      {updating ? "Updating..." : restart ? "Restart needed" : "Update"}
    </button>
  );
}
