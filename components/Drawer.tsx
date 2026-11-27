"use client";

import { type ReactNode, useEffect } from "react";

interface DrawerProps {
  title: string;
  closeLabel?: string;
  onClose: () => void;
  width?: string;
  side?: "left" | "right";
  overlay?: boolean;
  // Renders the drawer but visually hidden (display: none) instead of not rendering it at all — lets a
  // caller keep the drawer (and whatever state its children hold, e.g. ChatPanel's message history) alive
  // across close/reopen instead of losing it every time, while still fully removing it from view/layout.
  hidden?: boolean;
  children: ReactNode;
}

export default function Drawer({
  title,
  closeLabel = "✕ Close",
  onClose,
  width = "min(480px, 92vw)",
  side = "right",
  overlay = true,
  hidden = false,
  children,
}: DrawerProps) {
  // Closes on Escape — the chat/terminal drawers stay permanently mounted (just CSS-hidden, see the
  // `hidden` prop comment above) so their own listener would otherwise fire even while closed; guarded by
  // `hidden` so Escape only ever closes a drawer that's actually visible.
  useEffect(() => {
    if (hidden) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hidden, onClose]);

  const panel = (
    // biome-ignore lint/a11y/noStaticElementInteractions: only keeps a click inside the panel from reaching the backdrop
    // biome-ignore lint/a11y/useKeyWithClickEvents: same — no action of its own; Escape closes the drawer (window listener above)
    <div
      onClick={(e) => e.stopPropagation()}
      style={{
        width,
        height: "100%",
        background: "var(--panel-background)",
        borderLeft: side === "right" ? "1px solid var(--border-color)" : undefined,
        borderRight: side === "left" ? "1px solid var(--border-color)" : undefined,
        boxShadow: side === "right" ? "-8px 0 24px rgba(0,0,0,0.25)" : "8px 0 24px rgba(0,0,0,0.25)",
        padding: 16,
        display: "flex",
        flexDirection: "column",
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <h2 style={{ fontSize: 17, fontWeight: 600 }}>{title}</h2>
        <button type="button" onClick={onClose} style={{ padding: "4px 10px" }}>
          {closeLabel}
        </button>
      </div>
      <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>{children}</div>
    </div>
  );

  if (!overlay) {
    // No dimming overlay and no capturing clicks outside the panel — otherwise selecting/copying text on
    // the page (a click outside the panel while selecting) would close the panel. Closes only via the button.
    return (
      <div
        style={{
          display: hidden ? "none" : "block",
          position: "fixed",
          top: 0,
          bottom: 0,
          left: side === "left" ? 0 : undefined,
          right: side === "right" ? 0 : undefined,
          zIndex: 50,
        }}
      >
        {panel}
      </div>
    );
  }

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: click on the backdrop closes the drawer
    // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users close it with Escape (window listener above)
    <div
      onClick={onClose}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.5)",
        zIndex: 50,
        display: hidden ? "none" : "flex",
        justifyContent: side === "right" ? "flex-end" : "flex-start",
      }}
    >
      {panel}
    </div>
  );
}
