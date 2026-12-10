import React, { useMemo, useState } from "react";
import {
  Folder,
  FolderPlus,
  MessageSquare,
  Moon,
  Plus,
  Search,
  Settings,
  Sun,
  X,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import { baseName, formatRelativeTime } from "../lib/format";
import { SangiMark } from "./TitleBar";

export function Sidebar() {
  const {
    theme,
    toggleTheme,
    workspaces,
    activeWorkspace,
    selectWorkspace,
    addWorkspaceViaDialog,
    removeWorkspace,
    savedSessions,
    startFreshSession,
    resumeSavedSession,
    ompDetectInfo,
    setSettingsOpen,
    ompState,
  } = useApp();

  const [query, setQuery] = useState("");

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return savedSessions;
    return savedSessions.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        (s.cwd && s.cwd.toLowerCase().includes(q)) ||
        (s.model && s.model.toLowerCase().includes(q))
    );
  }, [query, savedSessions]);

  return (
    <aside className="flex h-full w-[260px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
      {/* Brand header */}
      <div className="flex items-center justify-between px-3.5 pt-3.5 pb-2.5">
        <div className="flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-primary)]">
            <SangiMark className="h-3.5 w-3.5" />
          </div>
          <div className="leading-tight">
            <div className="text-[13.5px] font-semibold tracking-tight text-[var(--text-primary)]">
              Sangi-omj
            </div>
            <div className="text-[10.5px] text-[var(--text-muted)]">
              sangi oh meri jaan
            </div>
          </div>
        </div>
        <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
          rust
        </span>
      </div>

      {/* Primary action: New Session */}
      <div className="px-3 pb-3">
        <button
          type="button"
          onClick={() => void startFreshSession()}
          className="flex w-full items-center justify-between rounded-lg bg-[var(--accent-bg)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
        >
          <span className="flex items-center gap-1.5">
            <Plus className="h-3.5 w-3.5" />
            New session
          </span>
          <kbd className="rounded bg-black/15 px-1 font-mono text-[10px] opacity-75">
            ⌘N
          </kbd>
        </button>
      </div>

      {/* Workspaces section */}
      <div className="border-t border-[var(--border-subtle)] px-3 py-2.5">
        <div className="mb-1.5 flex items-center justify-between px-1">
          <span className="text-[10.5px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Workspaces
          </span>
          <button
            type="button"
            onClick={() => void addWorkspaceViaDialog()}
            title="Open folder"
            className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <FolderPlus className="h-3 w-3" />
            <span>Open</span>
          </button>
        </div>
        <div className="max-h-36 space-y-0.5 overflow-y-auto">
          {workspaces.map((ws) => {
            const active = ws === activeWorkspace;
            return (
              <div
                key={ws}
                className={`group flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[12px] transition ${
                  active
                    ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60 hover:text-[var(--text-primary)]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => void selectWorkspace(ws)}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  title={ws}
                >
                  <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  <span className="truncate">{baseName(ws)}</span>
                </button>
                {workspaces.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeWorkspace(ws)}
                    title="Remove workspace from list"
                    className="hidden rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] group-hover:block"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Sessions search + history */}
      <div className="flex min-h-0 flex-1 flex-col border-t border-[var(--border-subtle)] px-3 pt-2.5">
        <div className="mb-2 flex items-center justify-between px-1">
          <span className="text-[10.5px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Sessions
          </span>
          <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
            {filteredSessions.length}
          </span>
        </div>

        <div className="relative mb-2">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter sessions…"
            className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-1 pr-2.5 pl-8 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
          />
        </div>

        <div className="flex-1 space-y-0.5 overflow-y-auto pb-3">
          {filteredSessions.length === 0 ? (
            <div className="px-2 py-6 text-center text-[11.5px] text-[var(--text-muted)]">
              No saved omp sessions yet.
            </div>
          ) : (
            filteredSessions.map((sess) => {
              const isActive = ompState.sessionId && sess.id.startsWith(ompState.sessionId.slice(0, 8));
              return (
                <button
                  key={sess.path}
                  type="button"
                  onClick={() => void resumeSavedSession(sess)}
                  className={`flex w-full flex-col gap-0.5 rounded-md px-2.5 py-2 text-left transition ${
                    isActive
                      ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60 hover:text-[var(--text-primary)]"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <MessageSquare className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                    <span className="truncate text-[12px] font-medium text-[var(--text-primary)]">
                      {sess.title}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pl-4.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                    <span className="truncate">
                      {sess.cwd ? baseName(sess.cwd) : "session"}
                    </span>
                    <span className="shrink-0">{formatRelativeTime(sess.updatedAt)}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* Footer: OMP version + theme + settings */}
      <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-3 py-2">
        <div className="min-w-0 truncate font-mono text-[11px] text-[var(--text-muted)]">
          {ompDetectInfo?.version || (ompDetectInfo?.found ? "omp ready" : "omp offline")}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggleTheme}
            title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title="Settings (⌘,)"
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </aside>
  );
}
