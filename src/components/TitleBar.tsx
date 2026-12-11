import React, { useState } from "react";
import {
  Command,
  Download,
  GitBranch,
  Loader2,
  PanelLeft,
  PanelRight,
  Plus,
  ShieldAlert,
  SlidersHorizontal,
  Terminal as TerminalIcon,
  X,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import { formatTokens } from "../lib/format";

export function SangiMark({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path d="M12 3.5L21 19.5H3L12 3.5Z" fill="currentColor" />
      <circle cx="12" cy="14.5" r="2.1" fill="var(--bg-canvas)" />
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
    tabs,
    activeTabId,
    switchTab,
    openNewTab,
    closeTab,
    createWorktreeAndOpenTab,
    exportActiveSessionMarkdown,
    gitStatus,
    sessionStats,
    connectionStatus,
    reconnectOmp,
  } = useApp();

  const [wtOpen, setWtOpen] = useState(false);
  const [branchInput, setBranchInput] = useState("");
  const [wtBusy, setWtBusy] = useState(false);
  const [wtError, setWtError] = useState<string | null>(null);

  const ctxPercent = sessionStats?.contextUsage?.percent;
  const ctxTokens = sessionStats?.contextUsage?.tokens;
  const ctxWindow = sessionStats?.contextUsage?.contextWindow;

  const handleCreateWorktree = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchInput.trim()) return;
    setWtBusy(true);
    setWtError(null);
    try {
      await createWorktreeAndOpenTab(branchInput.trim());
      setBranchInput("");
      setWtOpen(false);
    } catch (err) {
      setWtError(err instanceof Error ? err.message : String(err));
    } finally {
      setWtBusy(false);
    }
  };

  return (
    <header
      data-tauri-drag-region
      className="relative flex h-[42px] shrink-0 select-none items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-rail)] pr-2.5"
    >
      {/* Left: macOS traffic lights clearance + Sidebar toggle + Integrated Tabs */}
      <div className="flex min-w-0 flex-1 items-center gap-1 pl-[76px]" data-tauri-drag-region>
        <button
          type="button"
          onClick={() => setSidebarOpen((v) => !v)}
          title="Toggle sidebar (⌘B)"
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition ${
            sidebarOpen
              ? "text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
              : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <PanelLeft className="h-[15px] w-[15px]" strokeWidth={1.65} />
        </button>

        <div className="mx-1 h-3.5 w-[1px] shrink-0 bg-[var(--border-subtle)]" />

        {/* Integrated Minimal Session Tabs */}
        <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto py-1">
          {tabs.map((tab) => {
            const active = tab.id === activeTabId;
            const streaming = Boolean(tab.ompState.isStreaming);
            const hasApproval = tab.pendingUiRequests.length > 0;
            return (
              <div
                key={tab.id}
                className={`group flex h-7 max-w-[200px] shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] transition ${
                  active
                    ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)] font-medium"
                    : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-secondary)]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => switchTab(tab.id)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  {hasApproval ? (
                    <ShieldAlert className="h-3 w-3 shrink-0 text-[var(--status-amber)]" strokeWidth={1.8} />
                  ) : streaming ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--text-primary)]" strokeWidth={1.8} />
                  ) : tab.isWorktree ? (
                    <GitBranch className="h-3 w-3 shrink-0 text-[var(--status-blue)]" strokeWidth={1.7} />
                  ) : (
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{
                        backgroundColor:
                          tab.connectionStatus === "ready"
                            ? "var(--status-green)"
                            : tab.connectionStatus === "error"
                              ? "var(--status-red)"
                              : "var(--text-muted)",
                        opacity: active ? 1 : 0.65,
                      }}
                    />
                  )}
                  <span className="truncate">{tab.title}</span>
                </button>

                {tabs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void closeTab(tab.id)}
                    title="Close tab (⌘W)"
                    className="rounded p-0.5 text-[var(--text-muted)] opacity-0 transition hover:text-[var(--text-primary)] group-hover:opacity-100"
                  >
                    <X className="h-3 w-3" strokeWidth={1.7} />
                  </button>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => void openNewTab()}
            title="New tab (⌘T)"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.7} />
          </button>
        </div>
      </div>

      {/* Right: Quiet, minimal ghost action icons */}
      <div className="flex shrink-0 items-center gap-0.5 pl-2">
        {gitStatus.isGitRepo && gitStatus.branch && (
          <div className="relative flex items-center">
            <button
              type="button"
              onClick={() => {
                setInspectorTab("changes");
                setInspectorOpen(true);
              }}
              title="Open Source Control (Git)"
              className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 font-mono text-[11.5px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <GitBranch className="h-3.5 w-3.5 text-[var(--text-muted)]" strokeWidth={1.65} />
              <span className="max-w-[110px] truncate">{gitStatus.branch}</span>
              {gitStatus.files.length > 0 && (
                <span className="tabular-nums text-[11px] text-[var(--status-amber)]">
                  {gitStatus.files.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setWtError(null);
                setWtOpen((v) => !v);
              }}
              title="Launch isolated git worktree tab"
              className="flex h-7 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <Plus className="h-3 w-3" strokeWidth={1.7} />
            </button>

            {wtOpen && (
              <form
                onSubmit={handleCreateWorktree}
                style={{ boxShadow: "var(--shadow-popover)" }}
                className="absolute top-full right-0 z-40 mt-2 w-72 rounded-xl bg-[var(--bg-elevated)] p-3.5"
              >
                <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                  New worktree session
                </div>
                <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                  Start an isolated branch & parallel agent tab.
                </p>
                <input
                  type="text"
                  autoFocus
                  value={branchInput}
                  onChange={(e) => setBranchInput(e.target.value)}
                  placeholder="feat/parallel-work"
                  className="mt-2.5 w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
                {wtError && (
                  <div className="mt-1.5 font-mono text-[11px] text-[var(--status-red)]">
                    {wtError}
                  </div>
                )}
                <div className="mt-3 flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setWtOpen(false)}
                    className="rounded-md px-2.5 py-1 text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={wtBusy || !branchInput.trim()}
                    className="rounded-md bg-[var(--accent-bg)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-40"
                  >
                    {wtBusy ? "Creating…" : "Create"}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {ctxPercent !== undefined && ctxPercent > 0 && (
          <button
            type="button"
            onClick={() => {
              setInspectorTab("session");
              setInspectorOpen(true);
            }}
            title={`Context: ${formatTokens(ctxTokens)} / ${formatTokens(ctxWindow)}`}
            className="hidden h-7 items-center gap-1.5 rounded-md px-2 font-mono text-[11px] text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] lg:inline-flex"
          >
            <span className="tabular-nums">{ctxPercent.toFixed(0)}%</span>
          </button>
        )}

        <div className="mx-1 h-3.5 w-[1px] bg-[var(--border-subtle)]" />

        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          title="Command palette (⌘K)"
          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <Command className="h-[14px] w-[14px]" strokeWidth={1.65} />
        </button>

        <button
          type="button"
          onClick={() => openManagement("accounts")}
          title="Accounts, Local LLMs, MCP & Skills (⌘M)"
          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <SlidersHorizontal className="h-[14px] w-[14px]" strokeWidth={1.65} />
        </button>

        <button
          type="button"
          onClick={() => void exportActiveSessionMarkdown()}
          title="Export session to Markdown"
          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <Download className="h-[14px] w-[14px]" strokeWidth={1.65} />
        </button>

        <button
          type="button"
          onClick={() => setTerminalOpen((v) => !v)}
          title="Toggle terminal (⌘J)"
          className={`flex h-7 w-7 items-center justify-center rounded-md transition ${
            terminalOpen
              ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <TerminalIcon className="h-[14px] w-[14px]" strokeWidth={1.65} />
        </button>

        <button
          type="button"
          onClick={() => setInspectorOpen((v) => !v)}
          title="Toggle inspector (⌘I)"
          className={`flex h-7 w-7 items-center justify-center rounded-md transition ${
            inspectorOpen
              ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <PanelRight className="h-[15px] w-[15px]" strokeWidth={1.65} />
        </button>

        <button
          type="button"
          onClick={() => void reconnectOmp()}
          title={`OMP status: ${connectionStatus} (click to reconnect)`}
          className="ml-0.5 flex h-7 w-6 items-center justify-center rounded-md hover:bg-[var(--bg-surface-hover)]"
        >
          <span
            className="h-2 w-2 rounded-full"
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
        </button>
      </div>
    </header>
  );
}
