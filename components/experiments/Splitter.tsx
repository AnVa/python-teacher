import type { ResizablePane } from "@/hooks/useResizablePane";

// The handle between a pane and its neighbour: dragged, or moved with the arrow keys.
export default function Splitter({ pane, label }: { pane: ResizablePane; label: string }) {
  if (pane.hidden) return null;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a draggable, keyboard-focusable window splitter; <hr> can be neither
    <div
      role="separator"
      aria-orientation={pane.side === "bottom" ? "horizontal" : "vertical"}
      aria-label={label}
      aria-valuenow={pane.size}
      tabIndex={0}
      className="pt-splitter"
      onPointerDown={pane.startResize}
      onKeyDown={pane.resizeByKey}
    />
  );
}
