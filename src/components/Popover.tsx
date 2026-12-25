import React, { useEffect, useLayoutEffect, useRef, useState } from "react";

const TITLE_BAR = 48;
const EDGE = 16;

/** Closes a menu on a click outside `ref` or on Escape. */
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
      if (!ref.current?.contains(e.target as Node)) close.current(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Esc closes the menu; it must not also stop the running turn
      e.preventDefault();
      close.current(true);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, ref]);
}

/**
 * A button's menu, which must be in a `relative` box with it. Opens on the side with room and
 * never grows past the window. Arrow keys move through its buttons unless `ownKeys` is set.
 */
export function PopoverPanel({
  align = "left",
  ownKeys = false,
  className,
  children,
}: {
  align?: "left" | "right";
  ownKeys?: boolean;
  className: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ above: true, max: 480 });

  useLayoutEffect(() => {
    const panel = ref.current;
    const box = panel?.parentElement?.getBoundingClientRect();
    if (!panel || !box) return;
    const over = box.top - TITLE_BAR;
    const under = window.innerHeight - box.bottom - EDGE;
    const above = panel.scrollHeight <= over || over >= under;
    setPlace({ above, max: Math.max(140, above ? over : under) });
    if (!ownKeys) {
      const start =
        panel.querySelector<HTMLElement>("input") ??
        panel.querySelector<HTMLElement>('[aria-checked="true"]') ??
        items(panel)[0];
      start?.focus({ preventScroll: true });
    }
  }, [ownKeys]);

  return (
    <div
      ref={ref}
      style={
        {
          boxShadow: "var(--shadow-popover)",
          maxHeight: place.max,
          "--popover-max": `${place.max}px`,
        } as React.CSSProperties
      }
      onKeyDown={(e) => {
        if (ownKeys || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
        e.preventDefault();
        const all = items(e.currentTarget);
        const at = all.indexOf(document.activeElement as HTMLElement);
        const step = e.key === "ArrowDown" ? 1 : -1;
        all[(at + step + all.length) % all.length]?.focus();
      }}
      className={`sangi-pop absolute z-30 overflow-x-hidden overflow-y-auto rounded-xl bg-[var(--bg-elevated)] ${
        place.above ? "bottom-full mb-2 origin-bottom" : "top-full mt-2 origin-top"
      } ${align === "left" ? "left-0" : "right-0"} ${className}`}
    >
      {children}
    </div>
  );
}

function items(panel: HTMLElement): HTMLElement[] {
  return [...panel.querySelectorAll<HTMLElement>("[data-item]:not(:disabled)")];
}

/** One choice in a menu. */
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
      data-item
      role={checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={checked}
      disabled={disabled}
      title={title}
      onClick={onSelect}
      className={`flex min-h-8 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-body transition-colors disabled:opacity-40 ${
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
