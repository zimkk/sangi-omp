import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useCover } from "../lib/covers";
import { isImeKey } from "../lib/input";

const TITLE_BAR = 48;
const EDGE = 16;
const SIDE = 8;
const GAP = 8;
const LEAST = 140;

/** The open menus, which are drawn elsewhere, each with the box it belongs to. */
const menus = new Map<HTMLElement, HTMLElement>();

/** Whether `target` is in `el` or in a menu that belongs to it. */
export const holds = (el: HTMLElement | null, target: Node) =>
  !!el && (el.contains(target) || [...menus].some(([menu, box]) => menu.contains(target) && el.contains(box)));

/** What the part of the window that `el` is in leaves it from left to right. */
function column(el: HTMLElement): { left: number; right: number } {
  for (let up = el.parentElement; up; up = up.parentElement) {
    if (getComputedStyle(up).overflowX !== "visible") return up.getBoundingClientRect();
  }
  return { left: 0, right: window.innerWidth };
}

/** Closes a menu on a click outside `ref`, also one in a web page or another program, or on Escape. */
export function useDismiss(
  ref: React.RefObject<HTMLElement | null>,
  open: boolean,
  onClose: (byKey: boolean) => void
) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!holds(ref.current, e.target as Node)) close.current(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || isImeKey(e)) return;
      // Esc closes the menu; it must not also stop the running turn
      e.preventDefault();
      close.current(true);
    };
    const onBlur = () => close.current(false);
    window.addEventListener("blur", onBlur);
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, ref]);
}

interface PanelProps {
  align?: "left" | "right";
  ownKeys?: boolean;
  className: string;
  children: React.ReactNode;
}

/**
 * The menu of the box it is put in, such as one around a button. Drawn over the whole window, as
 * the terminal and other panels would cut it off. Opens on the side with room and never grows past
 * the window or the column it is in. Arrow keys move through its buttons unless `ownKeys` is set.
 */
export function PopoverPanel(props: PanelProps) {
  const mark = useRef<HTMLSpanElement>(null);
  const [box, setBox] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => setBox(mark.current?.parentElement ?? null), []);
  return (
    <>
      <span ref={mark} hidden />
      {box && createPortal(<Panel box={box} {...props} />, document.body)}
    </>
  );
}

const frameOf = (box: HTMLElement) => {
  const { left, top, width, height } = box.getBoundingClientRect();
  const side = column(box);
  return { left, top, width, height, from: side.left, to: side.right, tall: window.innerHeight };
};

function Panel({ box, align = "left", ownKeys = false, className, children }: PanelProps & { box: HTMLElement }) {
  const [frame, setFrame] = useState(() => ({ ...frameOf(box), content: 0 }));
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ above: true, max: 480, shift: 0, back: 0, wide: undefined as number | undefined });
  useCover(ref);

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    const over = frame.top - TITLE_BAR;
    const under = frame.tall - frame.top - frame.height - EDGE;
    const above = frame.content <= over || over >= under;
    const wide = frame.to - frame.from - 2 * SIDE;
    const width = Math.min(panel.offsetWidth, wide);
    const left = align === "left" ? frame.left : frame.left + frame.width - width;
    const shift = Math.max(frame.from + SIDE, Math.min(left, frame.to - SIDE - width)) - left;
    const room = above ? over : under;
    const max = Math.max(LEAST, room);
    // Where not even that fits it covers a part of its box
    setPlace({ above, max, shift, back: Math.max(0, Math.min(frame.content, max) - room), wide });
  }, [align, frame]);

  useLayoutEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    menus.set(panel, box);
    // Its box moves with the window, the panels around it, and what is typed next to it
    let next = 0;
    const follow = () => {
      const seen = frameOf(box);
      setFrame((was) => {
        // The longest it has been, so that it does not change sides while its choices are filtered
        const now = { ...seen, content: Math.max(was.content, panel.scrollHeight) };
        return (Object.keys(now) as (keyof typeof now)[]).every((k) => was[k] === now[k]) ? was : now;
      });
      next = requestAnimationFrame(follow);
    };
    follow();
    return () => {
      cancelAnimationFrame(next);
      menus.delete(panel);
    };
  }, [box]);

  useLayoutEffect(() => {
    const panel = ref.current;
    if (panel && !ownKeys) {
      const start =
        panel.querySelector<HTMLElement>('input:not([type="checkbox"])') ??
        panel.querySelector<HTMLElement>('[aria-checked="true"]') ??
        items(panel)[0] ??
        panel.querySelector<HTMLElement>("select");
      start?.focus({ preventScroll: true });
    }
  }, [ownKeys]);

  // The choice it starts with, which can be far down
  useLayoutEffect(() => {
    if (!ownKeys) ref.current?.querySelector(":focus")?.scrollIntoView({ block: "nearest" });
  }, [ownKeys, place.max]);

  return (
    <div
      className="pointer-events-none fixed z-40"
      // Nothing while its box is hidden, which then has no size
      hidden={!frame.width && !frame.height}
      style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }}
    >
      <div
        ref={ref}
        style={
          {
            boxShadow: "var(--shadow-popover)",
            maxHeight: place.max,
            maxWidth: place.wide,
            [place.above ? "marginBottom" : "marginTop"]: GAP - place.back,
          [align === "left" ? "marginLeft" : "marginRight"]: align === "left" ? place.shift : -place.shift,
            "--popover-max": `${place.max}px`,
          } as React.CSSProperties
        }
        onKeyDown={(e) => {
          if (e.key === "Tab" && !isImeKey(e)) {
            // Out of the menu the way goes on from its button, not from the end of the page
            const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button, input, select")].filter(
              (el) => el.tabIndex >= 0 && !el.matches(":disabled")
            );
            if (document.activeElement !== (e.shiftKey ? all[0] : all[all.length - 1])) return;
            if (e.shiftKey) e.preventDefault();
            box.querySelector("button")?.focus();
            return;
          }
          if (ownKeys || (e.target as Element).matches("select") || isImeKey(e) || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
          e.preventDefault();
          const all = items(e.currentTarget);
          const at = all.indexOf(document.activeElement as HTMLElement);
          const step = e.key === "ArrowDown" ? 1 : -1;
          all[(at + step + all.length) % all.length]?.focus();
        }}
        className={`sangi-pop pointer-events-auto absolute overflow-x-hidden overflow-y-auto rounded-2xl has-data-menu-end:scroll-pb-22 bg-[var(--bg-elevated)] ${
          place.above ? "bottom-full origin-bottom" : "top-full origin-top"
        } ${align === "left" ? "left-0" : "right-0"} ${className}`}
      >
        {children}
      </div>
    </div>
  );
}

/** The end of a menu that stays in view however long the rest of it is. Needs a menu with `p-1`. */
export function MenuFooter({ children }: { children: React.ReactNode }) {
  return (
    <div data-menu-end className="sticky bottom-0 -mx-1 mt-1 -mb-1 border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1 shadow-[0_4px_0_var(--bg-elevated)]">
      {children}
    </div>
  );
}

function items(panel: HTMLElement): HTMLElement[] {
  return [...panel.querySelectorAll<HTMLElement>("[data-item]:not(:disabled)")];
}

/** One choice in a menu. WebKit gives a button the focus on a click only when it has a tabIndex. */
export function MenuItem({
  icon: Icon,
  label,
  detail,
  checked,
  disabled,
  title,
  onSelect,
}: {
  icon?: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  label: string;
  detail?: string;
  checked?: boolean;
  disabled?: boolean;
  title?: string;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      tabIndex={0}
      data-item
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      disabled={disabled}
      title={title}
      onClick={onSelect}
      className={`flex min-h-9 w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-body transition-colors disabled:opacity-40 ${
        checked
          ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
          : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
      }`}
    >
      {Icon && <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.65} />}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{label}</span>
        {detail && <span className="block truncate text-caption text-[var(--text-muted)]">{detail}</span>}
      </span>
    </button>
  );
}

export function MenuHeading({ children }: { children: React.ReactNode }) {
  return <div className="px-2 pt-1.5 pb-1 text-caption text-[var(--text-muted)]">{children}</div>;
}

/** A button with a menu of `MenuItem`s. */
export function Menu({ label, title, trigger, className, panel, align, box: outer = "", children }: {
  label: string;
  title?: string;
  /** Of the button. */
  className: string;
  /** Of the menu, such as its width. */
  panel: string;
  align?: "left" | "right";
  /** Of the box around both. */
  box?: string;
  trigger: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useDismiss(box, open, (byKey) => {
    setOpen(false);
    if (byKey) button.current?.focus();
  });
  return (
    <div ref={box} className={"relative " + outer} onBlur={(event) => {
      // No target is no other place: WebKit gives none for a click on a button
      const to = event.relatedTarget;
      if (to && !holds(event.currentTarget, to)) setOpen(false);
    }}>
      <button type="button" tabIndex={0} ref={button} aria-label={label} title={title} aria-haspopup="menu" aria-expanded={open}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); }
        }}
        className={className}>
        {trigger}
      </button>
      {open && (
        <PopoverPanel align={align} className={panel + " p-1"}>
          <div role="menu" aria-label={label} onKeyDown={(event) => {
            if (event.key === "Home" || event.key === "End") {
              event.preventDefault();
              const items = event.currentTarget.querySelectorAll<HTMLButtonElement>("button");
              items[event.key === "Home" ? 0 : items.length - 1]?.focus();
            }
          }} onClick={(event) => {
            if ((event.target as Element).closest("[data-item]")) setOpen(false);
          }}>
            {children}
          </div>
        </PopoverPanel>
      )}
    </div>
  );
}
