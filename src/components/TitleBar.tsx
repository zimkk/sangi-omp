import React, { useState } from "react";
import {
  Command,
  Download,
  GitBranch,
  PanelLeft,
  PanelRight,
  RefreshCw,
  Sliders,
  Terminal as TerminalIcon,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import { baseName, formatTokens } from "../lib/format";

export function SangiMark({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M12 3L22 20H2L12 3Z" fill="currentColor" />
      <circle cx="12" cy="14.5" r="2.2" fill="var(--bg-canvas)" />
    </svg>
  );
}

export function TitleBar() {
  const {
    sidebarOpen,
    setSidebarOpen,
    inspectorOpen,
    setInspectorOpen,
    setInspectorTab,
    terminalOpen,
    setTerminalOpen,
    setCommandPaletteOpen,
    openManagement,
    activeWorkspace,
    activeSessionTitle,
    renameActiveSession,
    exportActiveSessionMarkdown,
    gitStatus,
    sessionStats,
    connectionStatus,
    reconnectOmp,
  } = useApp();

  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");

  const ctxPercent = sessionStats?.contextUsage?.percent;
  const ctxTokens = sessionStats?.contextUsage?.tokens;
  const ctxWindow = sessionStats?.contextUsage?.contextWindow;

  return (
    <header
      data-tauri-drag-region
      className="flex h-11 shrink-0 select-none items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3"
    >
      {/* Left: macOS traffic-light clearance + Sidebar toggle + Workspace/Git breadcrumb */}
      <div className="flex min-w-0 items-center gap-2 pl-[68px]" data-tauri-drag-region>
        <button
          type="button"
          onClick={() => setSidebarOpen((v) => !v)}
          title="Toggle Sidebar (⌘B)"
          className={`flex h-7 w-7 items-center justify-center rounded-md border transition ${
            sidebarOpen
              ? "border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
              : "border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
          }`}
        >
          <PanelLeft className="h-3.5 w-3.5" />
        </button>

        <div className="flex min-w-0 items-center gap-1.5 text-[12.5px]">
          <span className="truncate font-medium text-[var(--text-primary)]">
            {activeWorkspace ? baseName(activeWorkspace) : "No workspace"}
          </span>

          {gitStatus.isGitRepo && gitStatus.branch && (
            <button
              type="button"
              onClick={() => {
                setInspectorTab("changes");
                setInspectorOpen(true);
              }}
              title="Open Source Control (Git)"
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-[var(--text-primary)]"
            >
              <GitBranch className="h-3 w-3 text-[var(--text-muted)]" />
              {gitStatus.branch}
              {gitStatus.files.length > 0 && (
                <span className="ml-0.5 text-[var(--status-amber)]">
                  ·{gitStatus.files.length}
                </span>
              )}
            </button>
          )}

          <span className="text-[var(--border-strong)]">/</span>

          {editingTitle ? (
            <input
              type="text"
              autoFocus
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => {
                setEditingTitle(false);
                if (titleDraft.trim() && titleDraft.trim() !== activeSessionTitle) {
                  void renameActiveSession(titleDraft.trim());
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.currentTarget.blur();
                } else if (e.key === "Escape") {
                  setEditingTitle(false);
                }
              }}
              className="w-48 rounded border border-[var(--border-strong)] bg-[var(--bg-input)] px-1.5 py-0.5 text-[12px] text-[var(--text-primary)] outline-none"
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setTitleDraft(activeSessionTitle);
                setEditingTitle(true);
              }}
              title="Click to rename session (/rename)"
              className="max-w-[220px] truncate text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {activeSessionTitle}
            </button>
          )}
        </div>
      </div>

      {/* Right: Command Palette, Control Center, Context, Status, Export, Drawers */}
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          title="Command Palette (⌘K)"
          className="hidden h-7 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 text-[11.5px] text-[var(--text-muted)] transition hover:border-[var(--border-default)] hover:text-[var(--text-primary)] md:inline-flex"
        >
          <Command className="h-3 w-3" />
          <span>Search…</span>
          <kbd className="rounded border border-[var(--border-subtle)] px-1 font-mono text-[10px]">
            ⌘K
          </kbd>
        </button>

        <button
          type="button"
          onClick={() => openManagement("accounts")}
          title="Accounts, Local LLMs, MCP, Skills, Worktrees & Memory (⌘M)"
          className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 text-[11.5px] text-[var(--text-secondary)] transition hover:border-[var(--border-default)] hover:text-[var(--text-primary)]"
        >
          <Sliders className="h-3 w-3" />
          <span className="hidden lg:inline">Manage</span>
        </button>

        {ctxPercent !== undefined && (
          <div
            title={`Context usage: ${formatTokens(ctxTokens)} / ${formatTokens(ctxWindow)}`}
            className="hidden items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 font-mono text-[11px] text-[var(--text-secondary)] xl:flex"
          >
            <span className="h-1.5 w-8 overflow-hidden rounded-full bg-[var(--border-subtle)]">
              <span
                className="block h-full rounded-full transition-all"
                style={{
                  width: `${Math.min(100, Math.max(2, ctxPercent))}%`,
                  backgroundColor:
                    ctxPercent > 80
                      ? "var(--status-red)"
                      : ctxPercent > 55
                        ? "var(--status-amber)"
                        : "var(--text-primary)",
                }}
              />
            </span>
            <span>{ctxPercent.toFixed(1)}%</span>
          </div>
        )}

        <button
          type="button"
          onClick={() => void reconnectOmp()}
          title={`OMP runtime: ${connectionStatus} (click to reconnect)`}
          className="flex h-7 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 font-mono text-[11px] text-[var(--text-secondary)] transition hover:border-[var(--border-default)] hover:text-[var(--text-primary)]"
        >
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{
              backgroundColor:
                connectionStatus === "ready"
                  ? "var(--status-green)"
                  : connectionStatus === "connecting"
                    ? "var(--status-amber)"
                    : connectionStatus === "error"
                      ? "var(--status-red)"
                      : "var(--text-muted)",
            }}
          />
          <span className="hidden sm:inline">{connectionStatus}</span>
          {connectionStatus === "connecting" && <RefreshCw className="h-3 w-3 animate-spin" />}
        </button>

        <button
          type="button"
          onClick={() => void exportActiveSessionMarkdown()}
          title="Export session transcript to Markdown"
          className="flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[var(--text-muted)] transition hover:border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
        >
          <Download className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setTerminalOpen((v) => !v)}
          title="Toggle Terminal (⌘J)"
          className={`flex h-7 w-7 items-center justify-center rounded-md border transition ${
            terminalOpen
              ? "border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
              : "border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
          }`}
        >
          <TerminalIcon className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setInspectorOpen((v) => !v)}
          title="Toggle Inspector (⌘I)"
          className={`flex h-7 w-7 items-center justify-center rounded-md border transition ${
            inspectorOpen
              ? "border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
              : "border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
          }`}
        >
          <PanelRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  );
}
