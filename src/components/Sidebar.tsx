import React, { useMemo, useState } from "react";
import {
  Check,
  ChevronsUpDown,
  ExternalLink,
  Folder,
  FolderPlus,
  GitBranch,
  KeyRound,
  Moon,
  Pin,
  Search,
  Settings,
  SquarePen,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import { UpdateNotice } from "./Updates";
import { shortcut } from "../lib/platform";
import { baseName, formatRelativeTime } from "../lib/format";
import { SangiVoxelLogo } from "./SangiLogo";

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
    openSettings,
    setInspectorTab,
    setInspectorOpen,
    gitStatus,
    ompState,
    connectionStatus,
  } = useApp();

  const [query, setQuery] = useState("");
  const [wsOpen, setWsOpen] = useState(false);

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

    return [...list].sort((a, b) => {
      const ap = pinnedSessions.includes(a.path) ? 1 : 0;
      const bp = pinnedSessions.includes(b.path) ? 1 : 0;
      if (ap !== bp) return bp - ap;
      return b.updatedAt - a.updatedAt;
    });
  }, [pinnedSessions, query, savedSessions]);

  return (
    <aside className="flex h-full w-[252px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-rail)] select-none">
      {/* Branded Isometric Voxel Header */}
      <div className="flex items-center justify-between px-3.5 pt-3 pb-2.5">
        <div className="flex items-center gap-2">
          <SangiVoxelLogo className="h-[22px] w-[22px] shrink-0" />
          <div className="flex items-baseline gap-1.5">
            <span className="text-[13.5px] font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
              Sangi
            </span>
            <span className="font-mono text-[10.5px] font-medium" style={{ color: "var(--brand)" }}>
              omp
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void openNewTab()}
          title={`New session tab (${shortcut("⌘T")})`}
          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] transition hover:bg-[var(--brand-soft)] hover:text-[var(--brand)]"
        >
          <SquarePen className="h-[14px] w-[14px]" strokeWidth={1.7} />
        </button>
      </div>

      {/* Compact Workspace Switcher Dropdown */}
      <div className="relative px-2.5 pb-2">
        <button
          type="button"
          onClick={() => setWsOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-left transition hover:border-[var(--border-default)]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.65} />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-[12px] font-medium text-[var(--text-primary)]">
                {activeWorkspace ? baseName(activeWorkspace) : "Select folder"}
              </div>
              {gitStatus.isGitRepo && gitStatus.branch && (
                <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                  {gitStatus.branch}
                </div>
              )}
            </div>
          </div>
          <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.65} />
        </button>

        {wsOpen && (
          <div
            style={{ boxShadow: "var(--shadow-popover)" }}
            className="absolute top-full right-2.5 left-2.5 z-30 mt-1 overflow-hidden rounded-xl bg-[var(--bg-elevated)] p-1.5"
          >
            <div className="max-h-48 space-y-0.5 overflow-y-auto">
              {workspaces.map((ws) => {
                const active = ws === activeWorkspace;
                return (
                  <div
                    key={ws}
                    className={`group flex items-center gap-1 rounded-md px-2 py-1.5 text-[12px] transition ${
                      active
                        ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setWsOpen(false);
                        void selectWorkspace(ws);
                      }}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      title={ws}
                    >
                      <span className="truncate">{baseName(ws)}</span>
                    </button>
                    {active && <Check className="h-3 w-3 shrink-0" style={{ color: "var(--brand)" }} />}
                    {!active && workspaces.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeWorkspace(ws)}
                        className="hidden rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] group-hover:block"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="mt-1 border-t border-[var(--border-subtle)] pt-1">
              <button
                type="button"
                onClick={() => {
                  setWsOpen(false);
                  void addWorkspaceViaDialog();
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[12px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <FolderPlus className="h-3.5 w-3.5 text-[var(--text-muted)]" strokeWidth={1.65} />
                <span>Open folder…</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Subtle Thread Search */}
      <div className="px-2.5 pb-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
            strokeWidth={1.65}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search threads"
            className="w-full rounded-lg bg-[var(--bg-surface-hover)] py-1.5 pr-2.5 pl-8 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition focus:bg-[var(--bg-subtle)] focus:ring-1 focus:ring-[var(--border-strong)]"
          />
        </div>
      </div>

      {/* Threads List */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-2">
        <div className="mb-1 flex items-center justify-between px-2 pt-1">
          <span className="text-[11px] font-medium text-[var(--text-muted)]">Threads</span>
          {filteredSessions.length > 0 && (
            <span className="tabular-nums text-[10.5px] text-[var(--text-muted)]">
              {filteredSessions.length}
            </span>
          )}
        </div>

        <div className="flex-1 space-y-0.5 overflow-y-auto pb-3">
          {filteredSessions.length === 0 ? (
            <div className="px-2 py-8 text-center text-[11.5px] text-[var(--text-muted)]">
              No saved threads yet
            </div>
          ) : (
            filteredSessions.map((sess) => {
              const isActive = Boolean(ompState.sessionId) && sess.id === ompState.sessionId;
              const isPinned = pinnedSessions.includes(sess.path);
              return (
                <div
                  key={sess.path}
                  className={`group relative flex flex-col rounded-lg px-2 py-1.5 transition ${
                    isActive
                      ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {isActive && (
                    <span
                      className="pointer-events-none absolute top-2 bottom-2 left-0 w-[2px] rounded-full"
                      style={{ backgroundColor: "var(--brand)" }}
                    />
                  )}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void resumeSavedSession(sess, false)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                    >
                      {isPinned && (
                        <Pin className="h-2.5 w-2.5 shrink-0" style={{ color: "var(--brand)" }} />
                      )}
                      <span className="truncate text-[12.5px] leading-snug">{sess.title}</span>
                    </button>

                    <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                      <button
                        type="button"
                        onClick={() => void resumeSavedSession(sess, true)}
                        title="Open in new tab"
                        className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        <ExternalLink className="h-3 w-3" strokeWidth={1.65} />
                      </button>
                      <button
                        type="button"
                        onClick={() => togglePinSession(sess.path)}
                        title={isPinned ? "Unpin" : "Pin"}
                        className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        <Pin className="h-3 w-3" strokeWidth={1.65} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteSession(sess.path)}
                        title="Delete"
                        className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--status-red)]"
                      >
                        <Trash2 className="h-3 w-3" strokeWidth={1.65} />
                      </button>
                    </div>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between text-[10.5px] text-[var(--text-muted)]">
                    <span className="truncate">
                      {sess.cwd ? baseName(sess.cwd) : "session"}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {formatRelativeTime(sess.updatedAt)}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Bottom Utility Rows */}
      <div className="space-y-0.5 border-t border-[var(--border-subtle)] px-2 py-2">
        <button
          type="button"
          onClick={() => {
            setInspectorTab("changes");
            setInspectorOpen(true);
          }}
          className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[12px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <span className="flex items-center gap-2">
            <GitBranch className="h-3.5 w-3.5 text-[var(--text-muted)]" strokeWidth={1.65} />
            <span>Source Control</span>
          </span>
          {gitStatus.files.length > 0 && (
            <span
              className="tabular-nums font-mono text-[11px]"
              style={{ color: "var(--brand)" }}
            >
              {gitStatus.files.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => openSettings("accounts")}
          className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[12px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <span className="flex items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 text-[var(--text-muted)]" strokeWidth={1.65} />
            <span>Accounts & Agents</span>
          </span>
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{
              backgroundColor:
                connectionStatus === "ready"
                  ? "var(--status-green)"
                  : connectionStatus === "error"
                    ? "var(--brand)"
                    : "var(--text-muted)",
            }}
          />
        </button>
      </div>

      <UpdateNotice />

      {/* Micro Footer */}
      <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-3 py-1.5">
        <span className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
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
