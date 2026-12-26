import React, { useRef, useState } from "react";
import { PANEL_MIN, type PanelId } from "../lib/layout";
import { useLayout } from "../store/useLayout";

/** Which edge of the panel is dragged, and which way makes the panel larger. */
const EDGES = {
  sidebar: {
    label: "Resize sidebar",
    vertical: false,
    grow: 1,
    handle: "inset-y-0 -right-[4px] w-[8px] cursor-col-resize",
    line: "inset-y-0 left-[3px] w-[2px]",
  },
  inspector: {
    label: "Resize inspector",
    vertical: false,
    grow: -1,
    handle: "inset-y-0 -left-[4px] w-[8px] cursor-col-resize",
    line: "inset-y-0 left-[3px] w-[2px]",
  },
  browser: {
    label: "Resize browser",
    vertical: false,
    grow: -1,
    handle: "inset-y-0 -left-[4px] w-[8px] cursor-col-resize",
    line: "inset-y-0 left-[3px] w-[2px]",
  },
  terminal: {
    label: "Resize terminal",
    vertical: true,
    grow: -1,
    handle: "inset-x-0 -top-[4px] h-[8px] cursor-row-resize",
    line: "inset-x-0 top-[3px] h-[2px]",
  },
} as const;

/**
 * Gives a section its size and a draggable edge. Double-clicking the edge restores the
 * default size, arrow keys move it, and dragging it far past the minimum calls onCollapse.
 */
export function ResizablePanel({
  panel,
  onCollapse,
  fill = false,
  hidden = false,
  children,
}: {
  panel: PanelId;
  /** Takes all the room there is instead of its own size. */
  fill?: boolean;
  /** Keeps its content, unseen. */
  hidden?: boolean;
  onCollapse?: () => void;
  children: React.ReactNode;
}) {
  const { sizes, resizePanel, resetPanel } = useLayout();
  const size = sizes[panel];
  const edge = EDGES[panel];
  const dragRef = useRef<{ start: number; size: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [collapsing, setCollapsing] = useState(false);

  const position = (e: React.PointerEvent) => (edge.vertical ? e.clientY : e.clientX);

  const endDrag = (collapse: boolean) => {
    if (!dragRef.current) return;
    const before = dragRef.current.size;
    dragRef.current = null;
    setDragging(false);
    setCollapsing(false);
    if (collapse && onCollapse) {
      // Reopens at the size it had before this drag
      resizePanel(panel, before);
      onCollapse();
    }
  };

  return (
    <div
      hidden={hidden}
      className={fill ? "relative min-w-0 flex-1" : "relative shrink-0"}
      style={fill ? undefined : edge.vertical ? { height: size } : { width: size }}
    >
      <div className={`h-full w-full transition-opacity ${collapsing ? "opacity-40" : ""}`}>
        {children}
      </div>
      <div
        role="separator"
        hidden={fill}
        tabIndex={0}
        aria-label={edge.label}
        aria-orientation={edge.vertical ? "horizontal" : "vertical"}
        aria-valuenow={size}
        aria-valuemin={PANEL_MIN[panel]}
        title="Drag to resize, double-click to reset"
        className={`group/edge absolute z-20 touch-none outline-none select-none ${edge.handle}`}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = { start: position(e), size };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          const drag = dragRef.current;
          if (!drag) return;
          const next = drag.size + (position(e) - drag.start) * edge.grow;
          setCollapsing(Boolean(onCollapse) && next < PANEL_MIN[panel] / 2);
          resizePanel(panel, next);
        }}
        onPointerUp={() => endDrag(collapsing)}
        onLostPointerCapture={() => endDrag(false)}
        onDoubleClick={() => resetPanel(panel)}
        onKeyDown={(e) => {
          const [less, more] = edge.vertical ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
          const move = e.key === more ? 1 : e.key === less ? -1 : 0;
          if (!move) return;
          e.preventDefault();
          resizePanel(panel, size + move * edge.grow * (e.shiftKey ? 48 : 16));
        }}
      >
        <div
          className={`absolute rounded-full transition-colors delay-75 ${edge.line} ${
            dragging
              ? "bg-[var(--brand)]"
              : "group-hover/edge:bg-[var(--brand)]/60 group-focus-visible/edge:bg-[var(--brand)]"
          }`}
        />
      </div>
    </div>
  );
}
