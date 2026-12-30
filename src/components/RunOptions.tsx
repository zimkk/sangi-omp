import React, { useRef, useState } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import type { PermissionMode } from "../types/omp";
import { ModelSelect, modelBadge } from "./AgentsPanel";
import { PopoverPanel, holds, useDismiss } from "./Popover";
import { RunPermissions } from "./RunPermissions";

export const MODE_NAMES: Record<PermissionMode, string> = {
  ask: "Ask",
  plan: "Plan",
  auto_edits: "Auto-edits",
  yolo: "Bypass",
};

/** How a flow runs, behind one button that says what is set. */
export function RunOptions({
  lead,
  onLead,
  mode,
  onMode,
  isolated,
  onIsolated,
}: {
  lead: string;
  onLead: (model: string) => void;
  mode: PermissionMode;
  onMode: (mode: PermissionMode) => void;
  /** Undefined where there is no repository to copy. */
  isolated?: boolean;
  onIsolated: (isolated: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useDismiss(box, open, (byKey) => {
    setOpen(false);
    if (byKey) button.current?.focus();
  });
  const says = [lead && modelBadge(lead).name, MODE_NAMES[mode], isolated && "Separate copy"].filter(Boolean).join(" · ");
  return (
    <div ref={box} className="relative min-w-0" onBlur={(e) => {
      if (e.relatedTarget && !holds(e.currentTarget, e.relatedTarget)) setOpen(false);
    }}>
      <button
        ref={button}
        type="button"
        tabIndex={0}
        aria-expanded={open}
        aria-label={`Run options: ${says}`}
        title="How this flow runs"
        onClick={() => setOpen(!open)}
        className={`inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-body hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] ${
          mode === "yolo" ? "text-[var(--status-amber)]" : "text-[var(--text-secondary)]"
        }`}
      >
        <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" strokeWidth={1.65} />
        <span className="truncate">{says}</span>
        <ChevronDown className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
      </button>
      {open && (
        <PopoverPanel align="right" className="w-72 space-y-3 p-3 text-caption text-[var(--text-secondary)]">
          <label className="block space-y-1">
            <span>Model of the lead</span>
            <span className="flex"><ModelSelect label="Default model" value={lead} onPick={onLead} /></span>
          </label>
          <label className="block space-y-1 *:w-full">
            <span>Permissions</span>
            <RunPermissions mode={mode} onChange={onMode} />
          </label>
          {isolated !== undefined && (
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-0.5" checked={isolated} onChange={(e) => onIsolated(e.target.checked)} />
              <span>
                <span className="block text-[var(--text-primary)]">Work in a separate copy</span>
                Your files stay as they are until you review and merge the result.
              </span>
            </label>
          )}
        </PopoverPanel>
      )}
    </div>
  );
}
