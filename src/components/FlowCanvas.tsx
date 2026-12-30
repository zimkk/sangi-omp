import React, { useCallback, useEffect, useRef, useState } from "react";
import { Maximize2, Minus, Plus } from "lucide-react";
import {
  LEAD_ID,
  NODE_HEIGHT,
  NODE_WIDTH,
  wheelZooms,
  type FlowLink,
  type FlowNode,
  type FlowStatus,
} from "../lib/flow";
import type { TeamMember } from "../types/omp";
import { StatusCube, agentDuration, agentUsed, agentColor } from "./AgentsPanel";

const STATUS: Record<FlowStatus, { label: string; color: string }> = {
  lead: { label: "Lead agent", color: "--brand" },
  waiting: { label: "Waiting", color: "--status-amber" },
  running: { label: "Working", color: "--status-blue" },
  completed: { label: "Done", color: "--status-green" },
  failed: { label: "Failed", color: "--status-red" },
  stopped: { label: "Stopped", color: "--text-muted" },
};

interface View {
  x: number;
  y: number;
  zoom: number;
}

const clampZoom = (zoom: number) => Math.min(1.75, Math.max(0.3, zoom));

function curve(x1: number, y1: number, x2: number, y2: number): string {
  const bend = Math.max(40, Math.abs(x2 - x1) / 2);
  return `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`;
}

/** Nodes joined by curves, to pan, zoom, and drag. With `onLink`, nodes can be joined too. */
export function FlowCanvas({
  nodes,
  links,
  selected,
  now,
  leadActive,
  team,
  fitKey,
  onSelect,
  onMove,
  onLink,
}: {
  nodes: FlowNode[];
  links: FlowLink[];
  selected: string | null;
  now: number;
  leadActive: boolean;
  /** Names the agents that steps are given to. */
  team: TeamMember[];
  /** The picture is fitted to the window whenever this changes, even one the user arranged. */
  fitKey: string;
  onSelect: (id: string | null) => void;
  onMove: (id: string, x: number, y: number) => void;
  onLink?: (from: string, to: string) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 40, y: 40, zoom: 1 });
  const viewRef = useRef(view);
  viewRef.current = view;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const [joining, setJoining] = useState<{ from: string; x: number; y: number } | null>(null);

  /** The user panned, zoomed, or moved a node: the picture then stays as they left it. */
  const arranged = useRef(false);

  const fit = useCallback(() => {
    arranged.current = false;
    const box = frame.current?.getBoundingClientRect();
    const all = nodesRef.current;
    if (!box || all.length === 0) return;
    const left = Math.min(...all.map((n) => n.x));
    const top = Math.min(...all.map((n) => n.y));
    const width = Math.max(...all.map((n) => n.x)) + NODE_WIDTH - left;
    const height = Math.max(...all.map((n) => n.y)) + NODE_HEIGHT - top;
    const zoom = Math.min(1, clampZoom(Math.min((box.width - 80) / width, (box.height - 80) / height)));
    setView({
      zoom,
      x: (box.width - width * zoom) / 2 - left * zoom,
      y: (box.height - height * zoom) / 2 - top * zoom,
    });
  }, []);

  useEffect(fit, [fit, fitKey]);

  // Until then everything stays in view as nodes come and go and the side panel opens
  const layout = nodes.map((n) => `${n.id}:${n.x},${n.y}`).join(" ");
  useEffect(() => {
    if (!arranged.current) fit();
  }, [fit, layout]);
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (!arranged.current) fit();
    });
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, [fit]);

  /** Zooms while keeping the point under the pointer where it is. */
  const zoomBy = useCallback((factor: number, clientX?: number, clientY?: number) => {
    const box = frame.current?.getBoundingClientRect();
    if (!box) return;
    const px = (clientX ?? box.left + box.width / 2) - box.left;
    const py = (clientY ?? box.top + box.height / 2) - box.top;
    arranged.current = true;
    setView((v) => {
      const zoom = clampZoom(v.zoom * factor);
      const ratio = zoom / v.zoom;
      return { zoom, x: px - (px - v.x) * ratio, y: py - (py - v.y) * ratio };
    });
  }, []);

  // React's own wheel listener cannot stop the page from scrolling
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (wheelZooms(e)) {
        // The steps of a pinch are far smaller than those of a wheel
        const speed = e.ctrlKey && Math.abs(e.deltaY) < 50 ? 0.01 : 0.0015;
        zoomBy(Math.exp(-e.deltaY * speed), e.clientX, e.clientY);
        return;
      }
      arranged.current = true;
      setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    // WebKit's own events for a pinch
    let scale = 1;
    const onPinch = (event: Event) => {
      const e = event as MouseEvent & { scale: number };
      e.preventDefault();
      if (e.type === "gesturechange") zoomBy(e.scale / scale, e.clientX, e.clientY);
      scale = e.type === "gesturechange" ? e.scale : 1;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    el.addEventListener("gesturestart", onPinch, { passive: false });
    el.addEventListener("gesturechange", onPinch, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onPinch);
      el.removeEventListener("gesturechange", onPinch);
    };
  }, [zoomBy]);

  /** Follows the pointer until it is released, reporting how far it has gone. */
  const track = (
    e: React.PointerEvent,
    move: (dx: number, dy: number, ev: PointerEvent) => void,
    end?: (ev: PointerEvent | null) => void
  ) => {
    const { clientX, clientY, pointerId } = e;
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) move(ev.clientX - clientX, ev.clientY - clientY, ev);
    };
    const stop = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
      end?.(ev.type === "pointerup" ? ev : null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", stop);
    window.addEventListener("pointercancel", stop);
  };

  const startPan = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const { x, y } = viewRef.current;
    let moved = false;
    track(
      e,
      (dx, dy) => {
        moved ||= Math.hypot(dx, dy) > 3;
        if (!moved) return;
        arranged.current = true;
        setView((v) => ({ ...v, x: x + dx, y: y + dy }));
      },
      () => {
        if (!moved) onSelect(null);
      }
    );
  };

  const startDrag = (e: React.PointerEvent, node: FlowNode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    let moved = false;
    track(e, (dx, dy) => {
      moved ||= Math.hypot(dx, dy) > 3;
      if (!moved) return;
      arranged.current = true;
      const { zoom } = viewRef.current;
      onMove(node.id, Math.round(node.x + dx / zoom), Math.round(node.y + dy / zoom));
    });
  };

  const startJoin = (e: React.PointerEvent, from: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const at = (ev: { clientX: number; clientY: number }) => {
      const box = frame.current!.getBoundingClientRect();
      const { x, y, zoom } = viewRef.current;
      return { from, x: (ev.clientX - box.left - x) / zoom, y: (ev.clientY - box.top - y) / zoom };
    };
    setJoining(at(e));
    track(
      e,
      (_dx, _dy, ev) => setJoining(at(ev)),
      (ev) => {
        setJoining(null);
        const target = ev && document.elementFromPoint(ev.clientX, ev.clientY);
        const to = target?.closest<HTMLElement>("[data-node]")?.dataset.node;
        if (to && to !== from && to !== LEAD_ID) onLink?.(from, to);
      }
    );
  };

  const byId = new Map(nodes.map((n) => [n.id, n]));

  return (
    <div
      ref={frame}
      onPointerDown={startPan}
      className="relative min-h-40 min-w-0 flex-1 cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing"
      style={{
        backgroundImage: "radial-gradient(var(--border-default) 1px, transparent 1px)",
        backgroundSize: `${22 * view.zoom}px ${22 * view.zoom}px`,
        backgroundPosition: `${view.x}px ${view.y}px`,
      }}
    >
      <div
        className="absolute top-0 left-0"
        style={{
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
          transformOrigin: "0 0",
        }}
      >
        <svg className="pointer-events-none absolute top-0 left-0 h-px w-px overflow-visible" aria-hidden>
          {links.map(({ from, to }) => {
            const a = byId.get(from);
            const b = byId.get(to);
            if (!a || !b) return null;
            const color = b.status === "waiting" ? "--border-strong" : STATUS[b.status].color;
            return (
              <path
                key={`${from}>${to}`}
                d={curve(a.x + NODE_WIDTH, a.y + NODE_HEIGHT / 2, b.x, b.y + NODE_HEIGHT / 2)}
                fill="none"
                stroke={`var(${color})`}
                strokeWidth={b.status === "running" ? 2 : 1.5}
                className={b.status === "running" ? "sangi-flow-running" : undefined}
              />
            );
          })}
          {joining && byId.get(joining.from) && (
            <path
              d={curve(
                byId.get(joining.from)!.x + NODE_WIDTH,
                byId.get(joining.from)!.y + NODE_HEIGHT / 2,
                joining.x,
                joining.y
              )}
              fill="none"
              stroke="var(--brand)"
              strokeWidth={1.5}
              strokeDasharray="4 4"
            />
          )}
        </svg>

        {nodes.map((node) => {
          const { label, color: baseColor } = STATUS[node.status];
          const color = node.agent ? agentColor(node.agent) : baseColor;
          const active = node.status === "running" || (node.status === "lead" && leadActive);
          const member = team.find((m) => m.id === node.step?.member);
          return (
            <div
              key={node.id}
              data-node={node.id}
              onPointerDown={(e) => startDrag(e, node)}
              className="absolute"
              style={{ left: node.x, top: node.y, width: NODE_WIDTH, height: NODE_HEIGHT }}
            >
              <button
                type="button"
                aria-pressed={selected === node.id}
                onClick={() => onSelect(node.id)}
                className="flex h-full w-full cursor-pointer flex-col justify-between overflow-hidden rounded-xl border bg-[var(--bg-elevated)] p-2.5 text-left transition-shadow"
                style={{
                  borderColor: `var(${selected === node.id ? "--brand" : active ? color : "--border-default"})`,
                  boxShadow: active ? `0 0 22px -6px var(${color})` : undefined,
                }}
              >
                <span className="block w-full truncate text-body font-medium text-[var(--text-primary)]">
                  {node.title}
                </span>
                {member && member.name !== node.title && (
                  <span className="block w-full truncate text-caption text-[var(--text-secondary)]">{member.name}</span>
                )}
                <span className="flex w-full min-w-0 items-center gap-1.5 text-caption text-[var(--text-muted)]">
                  <StatusCube color={color} pulse={active} />
                  <span className="truncate">
                    {node.agent?.status === "pending" || node.agent?.retry ? "Waiting" : (node.status === "running" && node.agent?.activity) || label}
                  </span>
                </span>
                <span className="block w-full truncate font-mono text-micro text-[var(--text-muted)] tabular-nums">
                  {node.agent
                    ? `${agentDuration(node.agent, now)} · ${agentUsed(node.agent)}`
                    : "\u00a0"}
                </span>
              </button>
              {onLink && node.status !== "lead" && (
                <span
                  data-port
                  title="Drag to the step that runs after this one"
                  onPointerDown={(e) => startJoin(e, node.id)}
                  className="absolute top-1/2 -right-2 h-4 w-4 -translate-y-1/2 cursor-crosshair rounded-full border-2 border-[var(--bg-canvas)] bg-[var(--brand)]"
                />
              )}
            </div>
          );
        })}
      </div>

      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute bottom-3 left-3 flex cursor-default rounded-lg border border-[var(--border-default)] bg-[var(--bg-elevated)] p-0.5"
      >
        {[
          { label: "Zoom in", icon: Plus, run: () => zoomBy(1.2) },
          { label: "Zoom out", icon: Minus, run: () => zoomBy(1 / 1.2) },
          { label: "Fit to window", icon: Maximize2, run: fit },
        ].map(({ label, icon: Icon, run }) => (
          <button
            key={label}
            type="button"
            title={label}
            onClick={run}
            className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Icon className="h-3.5 w-3.5" strokeWidth={1.65} />
          </button>
        ))}
      </div>
    </div>
  );
}
