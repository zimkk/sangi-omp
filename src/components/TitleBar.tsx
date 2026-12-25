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
import { UpdatePill } from "./Updates";
import { isMacPlatform, shortcut } from "../lib/platform";
import { formatTokens } from "../lib/format";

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
    openSettings,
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
      {/* Left: macOS traffic lights clearance + Sidebar toggle + Integrated Branded Tabs */}
      <div
        className={`flex min-w-0 flex-1 items-center gap-1 ${isMacPlatform() ? "pl-[76px]" : "pl-2"}`}
        data-tauri-drag-region
      >
        <button
          type="button"
          onClick={() => setSidebarOpen((v) => !v)}
          title={`Toggle sidebar (${shortcut("⌘B")})`}
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition ${
            sidebarOpen
              ? "text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
              : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <PanelLeft className="h-[15px] w-[15px]" strokeWidth={1.65} />
        </button>

        <div className="mx-1 h-3.5 w-[1px] shrink-0 bg-[var(--border-subtle)]" />

        {/* Integrated Minimal Session Tabs with Ember active bar */}
        <div className="flex min-w-0 items-center gap-0.5 overflow-x-auto py-1">
          {tabs.map((tab) => {
            const active = tab.id === activeTabId;
            const streaming = Boolean(tab.ompState.isStreaming);
            const hasApproval = tab.pendingUiRequests.length > 0;
            return (
              <div
                key={tab.id}
                className={`group relative flex h-7 max-w-[200px] shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] transition ${
                  active
                    ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-secondary)]"
                }`}
              >
                {active && (
                  <span
                    className="pointer-events-none absolute right-2.5 bottom-0 left-2.5 h-[1.5px] rounded-full"
                    style={{ backgroundColor: "var(--brand)" }}
                  />
                )}
                <button
                  type="button"
                  onClick={() => switchTab(tab.id)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  {hasApproval ? (
                    <ShieldAlert className="h-3 w-3 shrink-0 text-[var(--status-amber)]" strokeWidth={1.8} />
                  ) : streaming ? (
                    <Loader2
                      className="h-3 w-3 shrink-0 animate-spin"
                      style={{ color: "var(--brand)" }}
                      strokeWidth={1.9}
                    />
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
                    title={`Close tab (${shortcut("⌘W")})`}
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
            title={`New tab (${shortcut("⌘T")})`}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.7} />
          </button>
        </div>
      </div>

      {/* Right: Quiet ghost controls */}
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
                <span className="tabular-nums text-[11px]" style={{ color: "var(--brand)" }}>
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

        <UpdatePill />

        <div className="mx-1 h-3.5 w-[1px] bg-[var(--border-subtle)]" />

        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          title={`Command palette (${shortcut("⌘K")})`}
          className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <Command className="h-[14px] w-[14px]" strokeWidth={1.65} />
        </button>

        <button
          type="button"
          onClick={() => openSettings("accounts")}
          title={`Settings: Accounts, Local LLMs, Appearance, MCP & Skills (${shortcut("⌘,")})`}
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
          title={`Toggle Sangi terminal (${shortcut("⌘J")})`}
          className={`flex h-7 w-7 items-center justify-center rounded-md transition ${
            terminalOpen
              ? "bg-[var(--brand-soft)] text-[var(--brand)]"
              : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <TerminalIcon className="h-[14px] w-[14px]" strokeWidth={1.65} />
        </button>

        <button
          type="button"
          onClick={() => setInspectorOpen((v) => !v)}
          title={`Toggle inspector (${shortcut("⌘I")})`}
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
