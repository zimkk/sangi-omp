import React, { useMemo, useState } from "react";
import {
  ExternalLink,
  Folder,
  FolderPlus,
  MessageSquare,
  Moon,
  Pin,
  Plus,
  Search,
  Settings,
  Sliders,
  Sun,
  Trash2,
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
    pinnedSessions,
    togglePinSession,
    deleteSession,
    openNewTab,
    resumeSavedSession,
    ompDetectInfo,
    setSettingsOpen,
    openManagement,
    ompState,
  } = useApp();

  const [query, setQuery] = useState("");

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? savedSessions.filter(
          (s) =>
            s.title.toLowerCase().includes(q) ||
            (s.cwd && s.cwd.toLowerCase().includes(q)) ||
            (s.model && s.model.toLowerCase().includes(q))
        )
      : savedSessions;

    // Sort pinned sessions first
    return [...list].sort((a, b) => {
      const ap = pinnedSessions.includes(a.path) ? 1 : 0;
      const bp = pinnedSessions.includes(b.path) ? 1 : 0;
      if (ap !== bp) return bp - ap;
      return b.updatedAt - a.updatedAt;
    });
  }, [pinnedSessions, query, savedSessions]);

  return (
    <aside className="flex h-full w-[264px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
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

      {/* Primary actions: New Tab + Control Center */}
      <div className="flex gap-1.5 px-3 pb-3">
        <button
          type="button"
          onClick={() => void openNewTab()}
          className="flex flex-1 items-center justify-between rounded-lg bg-[var(--accent-bg)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
        >
          <span className="flex items-center gap-1.5">
            <Plus className="h-3.5 w-3.5" />
            New tab
          </span>
          <kbd className="rounded bg-black/15 px-1 font-mono text-[10px] opacity-75">
            ⌘T
          </kbd>
        </button>

        <button
          type="button"
          onClick={() => openManagement("accounts")}
          title="Control Center (Accounts, Local LLMs, MCP, Skills, Worktrees, Memory) ⌘M"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <Sliders className="h-3.5 w-3.5" />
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
                className={`group flex items-center gap-1 rounded-md px-2 py-1.5 text-[12px] transition ${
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
                <button
                  type="button"
                  onClick={() => void openNewTab(ws)}
                  title="Open workspace in new parallel tab"
                  className="hidden rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] group-hover:block"
                >
                  <ExternalLink className="h-3 w-3" />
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
              const isActive =
                ompState.sessionId && sess.id.startsWith(ompState.sessionId.slice(0, 8));
              const isPinned = pinnedSessions.includes(sess.path);
              return (
                <div
                  key={sess.path}
                  className={`group flex flex-col gap-0.5 rounded-md px-2 py-1.5 transition ${
                    isActive
                      ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60 hover:text-[var(--text-primary)]"
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void resumeSavedSession(sess, false)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      {isPinned ? (
                        <Pin className="h-3 w-3 shrink-0 text-[var(--status-amber)]" />
                      ) : (
                        <MessageSquare className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                      )}
                      <span className="truncate text-[12px] font-medium text-[var(--text-primary)]">
                        {sess.title}
                      </span>
                    </button>

                    <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                      <button
                        type="button"
                        onClick={() => void resumeSavedSession(sess, true)}
                        title="Open in new tab"
                        className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)]"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => togglePinSession(sess.path)}
                        title={isPinned ? "Unpin session" : "Pin session"}
                        className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)]"
                      >
                        <Pin className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteSession(sess.path)}
                        title="Delete saved session"
                        className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--status-red-bg)] hover:text-[var(--status-red)]"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between pl-4.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                    <span className="truncate">
                      {sess.cwd ? baseName(sess.cwd) : "session"}
                    </span>
                    <span className="shrink-0">{formatRelativeTime(sess.updatedAt)}</span>
                  </div>
                </div>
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
