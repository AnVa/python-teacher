"use client";

import { type ReactNode, useEffect, useRef } from "react";
import { useDrawerResize } from "@/hooks/useDrawerResize";
import { MAX_VIEWPORT_SHARE, MIN_DRAWER_WIDTH } from "@/lib/utils/drawer-width";

interface DrawerProps {
  title: string;
  closeLabel?: string;
  onClose: () => void;
  width?: string;
  // Makes the drawer resizable by dragging its inner edge; the chosen width is remembered in the browser under this
  // name and `width` is the default until then.
  resizeKey?: string;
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
  resizeKey,
  side = "right",
  overlay = true,
  hidden = false,
  children,
}: DrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const { pixels, startResize, resizeByKey } = useDrawerResize(panelRef, resizeKey, side);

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
      ref={panelRef}
      onClick={(e) => e.stopPropagation()}
      style={{
        width: pixels === null ? width : pixels,
        maxWidth: resizeKey ? `${MAX_VIEWPORT_SHARE * 100}vw` : undefined,
        position: "relative",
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
      {resizeKey && (
        // biome-ignore lint/a11y/useSemanticElements: a draggable, keyboard-focusable window splitter; <hr> can be neither
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={`${title}: resize`}
          aria-valuenow={pixels ?? undefined}
          aria-valuemin={MIN_DRAWER_WIDTH}
          tabIndex={0}
          className="pt-resize-handle"
          onPointerDown={startResize}
          onKeyDown={resizeByKey}
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            [side === "right" ? "left" : "right"]: -4,
            width: 8,
            cursor: "col-resize",
            touchAction: "none",
            zIndex: 1,
          }}
        />
      )}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 12 }}>
        <h2 style={{ fontSize: 17, fontWeight: 600, minWidth: 0 }}>{title}</h2>
        {/* A long title wraps; the button keeps its one line and its size. */}
        <button type="button" onClick={onClose} style={{ padding: "4px 10px", flexShrink: 0, whiteSpace: "nowrap" }}>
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
