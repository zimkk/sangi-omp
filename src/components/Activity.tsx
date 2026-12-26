import React from "react";
import { Check } from "lucide-react";
import { clock } from "../lib/activity";
import { useNow } from "./AgentsPanel";
import { SangiVoxelLogo } from "./SangiLogo";

/** Four small blocks that light up in turn: something is running. */
export function WorkingMark({ className = "h-3 w-3" }: { className?: string }) {
  return (
    <span className={`sangi-cells shrink-0 ${className}`} aria-hidden="true">
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

/** The line that stays under the chat for as long as a run goes on. */
export function ActivityLine({
  label,
  since,
  hint,
}: {
  label: string;
  since?: number;
  hint?: string;
}) {
  const now = useNow(since !== undefined);
  return (
    <div className="sangi-rise flex items-center gap-2.5 py-1 pl-0.5 text-body text-[var(--text-muted)]">
      <SangiVoxelLogo className="h-5 w-5 shrink-0" working />
      <span role="status" className="min-w-0 truncate">
        {/* The key restarts the entrance, so each new step slides in */}
        <span key={label} className="sangi-rise inline-block">
          <span className="sangi-shimmer font-medium">{label}…</span>
        </span>
      </span>
      {since !== undefined && (
        <span className="shrink-0 font-mono text-micro tabular-nums opacity-80">
          {clock(now - since)}
        </span>
      )}
      {hint && <span className="shrink-0 text-micro opacity-70">{hint}</span>}
    </div>
  );
}

/** What is left of that line once the run is over. */
export function WorkedFor({ ms }: { ms: number }) {
  return (
    <div className="sangi-rise flex items-center gap-1.5 pl-0.5 text-micro text-[var(--text-muted)]">
      <Check className="sangi-check h-3 w-3 text-[var(--brand)]" strokeWidth={2.2} />
      Worked for {clock(ms)}
    </div>
  );
}
