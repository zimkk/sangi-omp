import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LayoutGrid, Maximize2, Minus, Plus, X } from "lucide-react";
import {
  LEAD_ID,
  NODE_HEIGHT,
  NODE_WIDTH,
  downwards,
  fitsDown,
  wheelZooms,
  type FlowLink,
  type FlowNode,
  type FlowStatus,
} from "../lib/flow";
import type { TeamMember } from "../types/omp";
import { StatusCube, agentDuration, agentUsed, agentColor } from "./AgentsPanel";

export const CANVAS_BUTTON =
  "rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-[var(--text-muted)]";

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

/** What the box of a node says below its name, in place of its status and what it used. */
export interface NodeLine {
  text: string;
  color?: string;
  note?: string;
  /** Something the user has to do. */
  alert?: boolean;
  /** Will not run. */
  dim?: boolean;
}

/** Where each picture was left, until the app closes. */
const views = new Map<string, { view: View; arranged: boolean; fitKey: string; vertical: boolean }>();

const linkKey = (link: FlowLink) => `${link.from}>${link.to}`;

/** Whether a connection leaves at the bottom rather than at the side. */
const runsDown = (a: FlowNode, b: FlowNode, down: boolean) =>
  b.y >= a.y + NODE_HEIGHT + 12 && (down || Math.abs(b.x - a.x) < NODE_WIDTH);

const curveDown = (x1: number, y1: number, x2: number, y2: number) => {
  const bend = Math.max(24, Math.abs(y2 - y1) / 2);
  return `M${x1},${y1} C${x1},${y1 + bend} ${x2},${y2 - bend} ${x2},${y2}`;
};

const LEAST_ZOOM = 0.15;
const clampZoom = (zoom: number) => Math.min(1.75, Math.max(LEAST_ZOOM, zoom));

function curve(x1: number, y1: number, x2: number, y2: number): string {
  const bend = Math.max(40, Math.abs(x2 - x1) / 2);
  return `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`;
}

/**
 * Nodes joined by curves, to pan, zoom, and drag. With `onLink`, nodes can be joined too, and with
 * `onUnlink` and `onDelete` taken apart again.
 */
export function FlowCanvas({
  nodes: given,
  free,
  links,
  selected,
  now,
  leadActive,
  team,
  viewKey,
  fitKey,
  line,
  tools,
  onSelect,
  onMove,
  onTidy,
  onLink,
  canLink,
  onUnlink,
  onDelete,
}: {
  nodes: FlowNode[];
  /** The user has not put anything in a place of its own. */
  free: boolean;
  links: FlowLink[];
  selected: string | null;
  now: number;
  leadActive: boolean;
  /** Names the agents that steps are given to. */
  team: TeamMember[];
  /** The picture comes back as it was left under the same key. */
  viewKey: string;
  /** The picture is fitted to the window whenever this changes, even one the user arranged. */
  fitKey: string;
  onSelect: (id: string | null) => void;
  line?: (node: FlowNode) => NodeLine | undefined;
  /** Buttons to show beside those for the zoom. */
  tools?: React.ReactNode;
  /** The places of all nodes, after one was moved. */
  onMove: (places: Record<string, { x: number; y: number }>, id: string) => void;
  /** Lets go of where the user put things. Without it there is nothing to tidy. */
  onTidy?: () => void;
  onLink?: (from: string, to: string) => void;
  canLink?: (from: string, to: string) => boolean;
  onUnlink?: (from: string, to: string) => void;
  onDelete?: (id: string) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>(() => {
    const left = views.get(viewKey);
    return left?.fitKey === fitKey ? left.view : { x: 40, y: 40, zoom: 1 };
  });
  const viewRef = useRef(view);
  viewRef.current = view;
  const [vertical, setVertical] = useState(() => views.get(viewKey)?.vertical ?? false);
  const down = free && vertical;
  const nodes = useMemo(() => (down ? downwards(given) : given), [down, given]);
  const givenRef = useRef(given);
  givenRef.current = given;
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;
  const [joining, setJoining] = useState<{ from: string; x: number; y: number; over?: string } | null>(null);
  /** The connection that was clicked. */
  const [picked, setPicked] = useState<string | null>(null);
  /** A drag ends in a click on what was dragged. */
  const dragged = useRef(false);

  /** The user panned, zoomed, or moved a node: the picture then stays as they left it. */
  const arranged = useRef(views.get(viewKey)?.fitKey === fitKey && views.get(viewKey)!.arranged);
  useEffect(() => {
    views.set(viewKey, { view, arranged: arranged.current, fitKey, vertical });
  }, [fitKey, vertical, view, viewKey]);

  const fit = useCallback(() => {
    arranged.current = false;
    const box = frame.current?.getBoundingClientRect();
    const all = nodesRef.current;
    if (!box || all.length === 0) return;
    setVertical(fitsDown(givenRef.current, box.width - 48, box.height - 96));
    const left = Math.min(...all.map((n) => n.x));
    const top = Math.min(...all.map((n) => n.y));
    const width = Math.max(...all.map((n) => n.x)) + NODE_WIDTH - left;
    const height = Math.max(...all.map((n) => n.y)) + NODE_HEIGHT - top;
    const edge = box.width < 480 ? 24 : 64;
    // Below the least zoom of the buttons, or a narrow window would cut it off
    const zoom = Math.min(1, Math.max(LEAST_ZOOM, Math.min((box.width - edge) / width, (box.height - 96) / height)));
    setView({
      zoom,
      x: (box.width - width * zoom) / 2 - left * zoom,
      // Above the buttons
      y: (box.height - 40 - height * zoom) / 2 - top * zoom,
    });
  }, []);

  /** The node to show once a side panel makes room for the picture again. */
  const unseen = useRef<string | null>(null);
  /** Moves the picture only as far as it takes to see all of a node. */
  const reveal = useCallback((id: string) => {
    const el = frame.current;
    const node = nodesRef.current.find((n) => n.id === id);
    // Nothing to do while a side panel takes its place
    unseen.current = el && !el.clientWidth ? id : null;
    if (!el || !node || !el.clientWidth) return;
    // A focused box beyond the edge makes the browser scroll what must not scroll
    el.scrollTo(0, 0);
    setView((v) => {
      const shift = (at: number, size: number, room: number) =>
        at < 16 ? 16 - at : at + size > room - 16 ? Math.max(16 - at, room - 16 - at - size) : 0;
      const x = shift(v.x + node.x * v.zoom, NODE_WIDTH * v.zoom, el.clientWidth);
      const y = shift(v.y + node.y * v.zoom, NODE_HEIGHT * v.zoom, el.clientHeight - 48);
      return x || y ? { ...v, x: v.x + x, y: v.y + y } : v;
    });
  }, []);

  const fitted = useRef(arranged.current ? fitKey : null);
  useEffect(() => {
    if (fitted.current !== fitKey) fit();
    fitted.current = fitKey;
  }, [fit, fitKey]);
  useEffect(() => {
    if (selected) setPicked(null);
    if (selected && arranged.current) reveal(selected);
  }, [reveal, selected]);

  // Until then everything stays in view as nodes come and go and the side panel opens
  const layout = nodes.map((n) => `${n.id}:${n.x},${n.y}`).join(" ");
  useEffect(() => {
    if (!arranged.current) fit();
  }, [fit, layout]);
  useEffect(() => {
    const observer = new ResizeObserver(() => {
      if (!arranged.current) fit();
      else if (unseen.current && frame.current?.clientWidth) reveal(unseen.current);
    });
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, [fit, reveal]);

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
        // Not a click on the lead, which moves along with the pointer
        dragged.current = true;
        arranged.current = true;
        setView((v) => ({ ...v, x: x + dx, y: y + dy }));
      },
      () => {
        if (moved) return;
        setPicked(null);
        onSelect(null);
      }
    );
  };

  const startDrag = (e: React.PointerEvent, node: FlowNode) => {
    if (e.button !== 0) return;
    // The lead of a plan stays at its start
    if (onLink && node.id === LEAD_ID) return;
    e.stopPropagation();
    let moved = false;
    track(e, (dx, dy) => {
      moved ||= Math.hypot(dx, dy) > 3;
      if (!moved) return;
      dragged.current = true;
      arranged.current = true;
      const { zoom } = viewRef.current;
      onMove(
        {
          ...Object.fromEntries(nodes.map((n) => [n.id, { x: n.x, y: n.y }])),
          [node.id]: { x: Math.round(node.x + dx / zoom), y: Math.round(node.y + dy / zoom) },
        },
        node.id
      );
    });
  };

  const startJoin = (e: React.PointerEvent, from: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const at = (ev: { clientX: number; clientY: number }) => {
      const box = frame.current!.getBoundingClientRect();
      const { x, y, zoom } = viewRef.current;
      const target = document.elementFromPoint(ev.clientX, ev.clientY);
      const to = target?.closest<HTMLElement>("[data-node]")?.dataset.node;
      const over = to && to !== from && to !== LEAD_ID ? to : undefined;
      return { from, x: (ev.clientX - box.left - x) / zoom, y: (ev.clientY - box.top - y) / zoom, over };
    };
    setJoining(at(e));
    track(
      e,
      (_dx, _dy, ev) => setJoining(at(ev)),
      (ev) => {
        setJoining(null);
        const to = ev && at(ev).over;
        if (to) onLink?.(from, to);
      }
    );
  };

  /** The box that has the keyboard. */
  const keyed = useRef<string | null>(null);
  const byId = new Map(nodes.map((n) => [n.id, n]));

  return (
    <div
      ref={frame}
      tabIndex={-1}
      onPointerDownCapture={() => (dragged.current = false)}
      onPointerDown={startPan}
      onKeyDown={(e) => {
        if ((e.key !== "Delete" && e.key !== "Backspace") || !frame.current?.contains(e.target as Node)) return;
        // The box that Tab went to comes before what was chosen earlier
        const box = keyed.current;
        if (box === LEAD_ID) return;
        const link = !box && picked && links.find((l) => linkKey(l) === picked);
        if (link && onUnlink) onUnlink(link.from, link.to);
        else if (onDelete && (box ?? selected) && (box ?? selected) !== LEAD_ID) onDelete((box ?? selected)!);
        else return;
        e.preventDefault();
        setPicked(null);
        keyed.current = null;
        // What had the focus is gone
        frame.current.focus();
      }}
      className="relative min-h-40 outline-none min-w-0 flex-1 cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing"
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
            const key = `${from}>${to}`;
            const own = picked === key;
            const color = own ? "--brand" : b.status === "waiting" ? "--border-strong" : STATUS[b.status].color;
            const below = runsDown(a, b, down);
            const [x1, y1, x2, y2] = below
              ? [a.x + NODE_WIDTH / 2, a.y + NODE_HEIGHT, b.x + NODE_WIDTH / 2, b.y - 5]
              : [a.x + NODE_WIDTH, a.y + NODE_HEIGHT / 2, b.x - 5, b.y + NODE_HEIGHT / 2];
            const d = below ? curveDown(x1, y1, x2, y2) : curve(x1, y1, x2, y2);
            return (
              <g key={key} className="group/link">
                <path
                  d={d}
                  fill="none"
                  stroke={`var(${color})`}
                  strokeWidth={own || b.status === "running" ? 2 : 1.5}
                  className={b.status === "running" ? "sangi-flow-running" : undefined}
                />
                <path
                  d={
                    below
                      ? `M${x2 - 4.5},${y2 - 3} L${x2},${y2 + 4} L${x2 + 4.5},${y2 - 3} Z`
                      : `M${x2 - 3},${y2 - 4.5} L${x2 + 4},${y2} L${x2 - 3},${y2 + 4.5} Z`
                  }
                  fill={`var(${color})`}
                />
                {onUnlink && from !== LEAD_ID && (
                  <g
                    className="pointer-events-auto cursor-pointer"
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.stopPropagation();
                      frame.current?.focus();
                    }}
                    onClick={() => {
                      onSelect(null);
                      setPicked(own ? null : key);
                    }}
                  >
                    <title>{`${b.title} runs after ${a.title}. Click to disconnect them.`}</title>
                    <path d={d} fill="none" stroke="transparent" strokeWidth={18} style={{ pointerEvents: "stroke" }} />
                    <path
                      d={d}
                      fill="none"
                      stroke="var(--brand)"
                      strokeWidth={2}
                      className="opacity-0 transition-opacity group-hover/link:opacity-60"
                    />
                  </g>
                )}
              </g>
            );
          })}
          {joining && byId.get(joining.from) && (
            <path
              d={
                down
                  ? curveDown(
                      byId.get(joining.from)!.x + NODE_WIDTH / 2,
                      byId.get(joining.from)!.y + NODE_HEIGHT,
                      joining.x,
                      joining.y
                    )
                  : curve(
                      byId.get(joining.from)!.x + NODE_WIDTH,
                      byId.get(joining.from)!.y + NODE_HEIGHT / 2,
                      joining.x,
                      joining.y
                    )
              }
              fill="none"
              stroke="var(--brand)"
              strokeWidth={1.5}
              strokeDasharray="4 4"
            />
          )}
        </svg>

        {links
          .filter((l) => onUnlink && linkKey(l) === picked && byId.has(l.from) && byId.has(l.to))
          .map((l) => {
            const [a, b] = [byId.get(l.from)!, byId.get(l.to)!];
            return (
              <button
                key={picked}
                type="button"
                title="Disconnect (Delete)"
                aria-label={`Disconnect ${b.title} from ${a.title}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => {
                  setPicked(null);
                  onUnlink!(l.from, l.to);
                }}
                className="absolute z-10 flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-[var(--brand)] bg-[var(--bg-elevated)] text-[var(--brand)]"
                style={
                  runsDown(a, b, down)
                    ? { left: (a.x + b.x + NODE_WIDTH) / 2, top: (a.y + NODE_HEIGHT + b.y) / 2 }
                    : { left: (a.x + NODE_WIDTH + b.x) / 2, top: (a.y + b.y + NODE_HEIGHT) / 2 }
                }
              >
                <X className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            );
          })}

        {nodes.map((node) => {
          const { label, color: baseColor } = STATUS[node.status];
          const says = line?.(node);
          const color = says?.color ?? (node.agent ? agentColor(node.agent) : baseColor);
          const target = joining?.over === node.id;
          const refused = target && canLink?.(joining!.from, node.id) === false;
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
                onClick={(e) => {
                  // Keys click as well, without a pointer that could have dragged
                  if (e.detail > 0 && dragged.current) return;
                  onSelect(node.id);
                }}
                onFocus={(e) => {
                  if (!e.currentTarget.matches(":focus-visible")) return;
                  keyed.current = node.id;
                  arranged.current = true;
                  reveal(node.id);
                }}
                onBlur={() => (keyed.current = null)}
                className="flex h-full w-full cursor-pointer flex-col justify-between overflow-hidden rounded-xl border bg-[var(--bg-elevated)] p-2.5 text-left transition-shadow"
                style={{
                  borderColor: `var(${
                    refused
                      ? "--status-red"
                      : target || selected === node.id
                        ? "--brand"
                        : says?.alert
                          ? "--status-amber"
                          : active
                            ? color
                            : "--border-default"
                  })`,
                  borderStyle: says?.dim ? "dashed" : undefined,
                  boxShadow: says?.alert ? "0 0 22px -6px var(--status-amber)" : active ? `0 0 22px -6px var(${color})` : undefined,
                }}
              >
                <span className="block w-full truncate text-body font-medium text-[var(--text-primary)]">
                  {node.title}
                </span>
                {!says && member && member.name !== node.title && (
                  <span className="block w-full truncate text-caption text-[var(--text-secondary)]">{member.name}</span>
                )}
                <span className="flex w-full min-w-0 items-center gap-1.5 text-caption text-[var(--text-muted)]">
                  <StatusCube color={color} pulse={active && !says?.alert} />
                  <span className={`truncate ${says?.alert ? "text-[var(--status-amber)]" : ""}`} title={says?.text}>
                    {says?.text ?? (node.agent?.status === "pending" || node.agent?.retry ? "Waiting" : (node.status === "running" && node.agent?.activity) || label)}
                  </span>
                </span>
                <span
                  className={`block w-full truncate text-[var(--text-muted)] ${
                    says?.note ? "text-caption" : "font-mono text-micro tabular-nums"
                  }`}
                >
                  {says?.note ?? (node.agent
                    ? `${agentDuration(node.agent, now)} · ${agentUsed(node.agent)}`
                    : "\u00a0")}
                </span>
              </button>
              {onLink && node.status !== "lead" && (
                <span
                  data-port
                  title="Drag to the step that runs after this one"
                  onPointerDown={(e) => startJoin(e, node.id)}
                  className={`absolute h-4 w-4 cursor-crosshair rounded-full border-2 border-[var(--bg-canvas)] bg-[var(--brand)] ${
                    down ? "-bottom-2 left-1/2 -translate-x-1/2" : "top-1/2 -right-2 -translate-y-1/2"
                  }`}
                />
              )}
            </div>
          );
        })}
      </div>

      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute bottom-3 left-3 flex max-w-[calc(100%-1.5rem)] cursor-default flex-wrap items-center gap-1.5 *:shrink-0 *:rounded-lg *:border *:border-[var(--border-default)] *:bg-[var(--bg-elevated)] *:p-0.5"
      >
        {tools}
        <div className="flex">
        {[
          { label: "Zoom in", icon: Plus, run: () => zoomBy(1.2) },
          { label: "Zoom out", icon: Minus, run: () => zoomBy(1 / 1.2) },
          { label: "Fit to window", icon: Maximize2, run: fit },
          ...(onTidy
            ? [
                {
                  label: "Tidy up",
                  icon: LayoutGrid,
                  run: () => {
                    arranged.current = false;
                    onTidy();
                    // Also when nothing had been moved
                    fit();
                  },
                },
              ]
            : []),
        ].map(({ label, icon: Icon, run }) => (
          <button
            key={label}
            type="button"
            title={label}
            aria-label={label}
            onClick={run}
            className={CANVAS_BUTTON}
          >
            <Icon className="h-3.5 w-3.5" strokeWidth={1.65} />
          </button>
        ))}
        </div>
      </div>
    </div>
  );
}
