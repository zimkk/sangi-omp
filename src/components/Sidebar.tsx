import React from "react";
import {
  GitBranch,
  KeyRound,
  Moon,
  Settings,
  SquarePen,
  Sun,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import { UpdateNotice } from "./Updates";
import { shortcut } from "../lib/platform";
import { ThreadList } from "./ThreadList";
import { SangiVoxelLogo } from "./SangiLogo";

export function Sidebar() {
  const {
    theme,
    toggleTheme,
    openNewTab,
    ompDetectInfo,
    openSettings,
    setInspectorTab,
    setInspectorOpen,
    gitStatus,
  } = useApp();

  return (
    <aside className="flex h-full w-full flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-rail)] select-none">
      {/* Branded Isometric Voxel Header */}
      <div className="flex items-center justify-between px-3.5 pt-3 pb-2.5">
        <div className="flex items-center gap-2">
          <SangiVoxelLogo className="h-[22px] w-[22px] shrink-0" />
          <div className="flex items-baseline gap-1.5">
            <span className="text-lead font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Sangi
            </span>
            <span className="font-mono text-micro font-medium" style={{ color: "var(--brand)" }}>
              omp
            </span>
          </div>
        </div>
      </div>

      <div className="px-2 pb-2">
        <button
          type="button"
          onClick={() => void openNewTab()}
          className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-body font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)]"
        >
          <SquarePen className="h-3.5 w-3.5 text-[var(--brand)]" strokeWidth={1.8} />
          <span className="flex-1 text-left">New session</span>
          <kbd className="text-micro text-[var(--text-muted)]">{shortcut("⌘T")}</kbd>
        </button>
      </div>

      <ThreadList />

      {/* Bottom Utility Rows */}
      <div className="space-y-0.5 border-t border-[var(--border-subtle)] px-2 py-2">
        <button
          type="button"
          onClick={() => {
            setInspectorTab("changes");
            setInspectorOpen(true);
          }}
          className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-body text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <span className="flex items-center gap-2">
            <GitBranch className="h-3.5 w-3.5 text-[var(--text-muted)]" strokeWidth={1.65} />
            <span>Source Control</span>
          </span>
          {gitStatus.files.length > 0 && (
            <span className="text-caption text-[var(--text-muted)] tabular-nums">
              {gitStatus.files.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => openSettings("accounts")}
          className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-body text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <span className="flex items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 text-[var(--text-muted)]" strokeWidth={1.65} />
            <span>Accounts & Agents</span>
          </span>
        </button>
      </div>

      <UpdateNotice />

      {/* Micro Footer */}
      <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-3 py-1.5">
        <span className="truncate font-mono text-micro text-[var(--text-muted)]">
          {ompDetectInfo?.version || "omp"}
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={toggleTheme}
            title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            {theme === "dark" ? (
              <Sun className="h-3.5 w-3.5" strokeWidth={1.65} />
            ) : (
              <Moon className="h-3.5 w-3.5" strokeWidth={1.65} />
            )}
          </button>
          <button
            type="button"
            onClick={() => openSettings("general")}
            title={`Settings (${shortcut("⌘,")})`}
            className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Settings className="h-3.5 w-3.5" strokeWidth={1.65} />
          </button>
        </div>
      </div>
    </aside>
  );
}
