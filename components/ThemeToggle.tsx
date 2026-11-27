"use client";

import { useEffect, useState } from "react";

const STORAGE_KEY = "pt-theme";

function currentTheme(): "light" | "dark" {
  // Mirrors THEME_INIT_SCRIPT in app/layout.tsx — whichever theme is already applied to <html> (set either
  // by that pre-paint script from localStorage, or left to the OS preference if nothing was ever chosen).
  const attr = document.documentElement.dataset.theme;
  if (attr === "dark" || attr === "light") return attr;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

// A floating theme toggle, present on every page (mounted once in app/layout.tsx), bottom-left. The lesson page's own
// floating buttons (components/lesson/LessonChrome.tsx): terminal top-left, "all topics" right next to this one, chat
// bottom-right.
export default function ThemeToggle() {
  // null until mounted: the real theme can only be read from the DOM/matchMedia on the client, and
  // guessing wrong during SSR would cause a hydration mismatch — render a neutral placeholder instead
  // until the real value is known, which happens on the very next tick after mount.
  const [theme, setTheme] = useState<"light" | "dark" | null>(null);

  useEffect(() => {
    // Genuinely has to be an effect, not a render-time read: document/matchMedia don't exist during server
    // rendering, so reading them directly in the render body would throw/mismatch between server and
    // client output (same reasoning as the lesson page's own localStorage-reading effect).
    setTheme(currentTheme());
  }, []);

  function toggle() {
    const next = currentTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Private-window/blocked storage — the toggle still works for this tab, it just won't be remembered.
    }
    setTheme(next);
  }

  return (
    <button
      type="button"
      onClick={toggle}
      className="pt-floating"
      title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
      style={{
        position: "fixed",
        left: 12,
        bottom: 12,
        width: 36,
        height: 36,
        padding: 0,
        borderRadius: "50%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontSize: 16,
        zIndex: 40,
        boxShadow: "var(--card-shadow)",
      }}
    >
      {theme === null ? "" : theme === "dark" ? "☀️" : "🌙"}
    </button>
  );
}
