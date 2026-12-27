import React from "react";
import type { PermissionMode } from "../types/omp";

/** Applies to this launch only. Never inherit elevated access from another tab. */
export function RunPermissions({ mode, onChange }: {
  mode: PermissionMode;
  onChange: (mode: PermissionMode) => void;
}) {
  return (
    <select
      aria-label="Permissions for this run"
      title={mode === "yolo" ? "Run every tool without asking" : "Permissions for this run"}
      value={mode}
      onChange={(e) => onChange(e.target.value as PermissionMode)}
      className="rounded-md bg-[var(--bg-input)] px-2 py-1 text-body text-[var(--text-secondary)]"
    >
      <option value="ask">Ask</option>
      <option value="plan">Plan</option>
      <option value="auto_edits">Auto-edits</option>
      <option value="yolo">Bypass</option>
    </select>
  );
}
