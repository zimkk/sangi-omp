import React from "react";
import {
  Command,
  GitBranch,
  Globe,
  Loader2,
  PanelLeft,
  PanelRight,
  Plus,
  ShieldAlert,
  Terminal as TerminalIcon,
  X,
  Workflow,
} from "lucide-react";
import { sessionStage } from "../lib/orchestration";
import { isAtWork } from "../lib/activity";
import { WorkingMark } from "./Activity";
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
    terminals,
    browser,
    setCommandPaletteOpen,
    tabs,
    activeTabId,
    switchTab,
    openNewTab,
    closeTab,
    mainView,
    setMainView,
    sessionStats,
    connectionStatus,
    reconnectOmp,
  } = useApp();

  const ctxPercent = sessionStats?.contextUsage?.percent;
  const ctxTokens = sessionStats?.contextUsage?.tokens;
  const ctxWindow = sessionStats?.contextUsage?.contextWindow;

  return (
    <header
      data-tauri-drag-region
      className="relative flex h-[42px] shrink-0 select-none items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-rail)] pr-2.5"
    >
      {/* Left: macOS traffic lights clearance + Sidebar toggle + Integrated Branded Tabs */}
      <div
        className={`flex min-w-0 flex-1 items-center gap-1 ${isMacPlatform() ? "pl-[calc(76px/var(--ui-zoom,1))]" : "pl-2"}`}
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
            const streaming = isAtWork(tab);
            const hasApproval = tab.pendingUiRequests.length > 0;
            return (
              <div
                key={tab.id}
                className={`group relative flex h-7 max-w-[200px] shrink-0 items-center gap-1.5 rounded-md px-2.5 text-body transition ${
                  active
                    ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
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
                    <WorkingMark />
                  ) : tab.isWorktree ? (
                    <GitBranch className="h-3 w-3 shrink-0 text-[var(--status-blue)]" strokeWidth={1.7} />
                  ) : (
                    tab.connectionStatus !== "ready" && (
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          tab.connectionStatus === "error"
                            ? "bg-[var(--status-red)]"
                            : "bg-[var(--text-muted)]"
                        }`}
                      />
                    )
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
        {ctxPercent !== undefined && ctxPercent > 0 && (
          <button
            type="button"
            onClick={() => {
              setInspectorTab("session");
              setInspectorOpen(true);
            }}
            title={`Context: ${formatTokens(ctxTokens)} / ${formatTokens(ctxWindow)}`}
            className="hidden h-7 items-center gap-1.5 rounded-md px-2 font-mono text-caption text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] lg:inline-flex"
          >
            <span className="tabular-nums">{ctxPercent.toFixed(0)}%</span>
          </button>
        )}

        <UpdatePill />

        <div className="mx-1 h-3.5 w-[1px] bg-[var(--border-subtle)]" />

        <button
          type="button"
          onClick={() => setMainView((v) => (v === "chat" ? "board" : "chat"))}
          title={`Orchestrator: board and flow of all sessions (${shortcut("⌘⇧O")})`}
          aria-pressed={mainView !== "chat"}
          className={`relative flex h-7 items-center gap-1.5 rounded-md px-2 text-caption transition-colors ${
            mainView !== "chat"
              ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Workflow className="h-[14px] w-[14px]" strokeWidth={1.65} />
          <span className="hidden sm:inline">Board</span>
          {tabs.some((t) => t.id !== activeTabId && sessionStage(t) === "needs_you") && (
            <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-[var(--status-amber)]" />
          )}
        </button>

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
          onClick={() => terminals.setOpen((v) => !v)}
          title={`Toggle Sangi terminal (${shortcut("⌘J")})${
            terminals.unseen && `\nStill running: ${terminals.unseen}`
          }`}
          aria-pressed={terminals.open}
          className={`relative flex h-7 w-7 items-center justify-center rounded-md transition ${
            terminals.open
              ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          }`}
        >
          <TerminalIcon className="h-[14px] w-[14px]" strokeWidth={1.65} />
          {terminals.unseen && (
            <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-[var(--status-green)]" />
          )}
        </button>

        {browser.supported && (
          <button
            type="button"
            onClick={() => browser.setOpen((v) => !v)}
            title={`Toggle browser (${shortcut("⌘⇧B")})`}
            aria-pressed={browser.open}
            className={`relative flex h-7 w-7 items-center justify-center rounded-md transition ${
              browser.open
                ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <Globe className="h-[14px] w-[14px]" strokeWidth={1.65} />
            {!browser.open && browser.working[activeTabId] && (
              <span className="absolute top-1 right-1 h-1.5 w-1.5 rounded-full bg-[var(--brand)]" />
            )}
          </button>
        )}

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

        {connectionStatus !== "ready" && (
          <button
            type="button"
            disabled={connectionStatus === "connecting"}
            onClick={() => void reconnectOmp()}
            className="ml-1 inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-caption text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{
                backgroundColor:
                  connectionStatus === "error"
                    ? "var(--status-red)"
                    : connectionStatus === "connecting"
                      ? "var(--status-amber)"
                      : "var(--text-muted)",
              }}
            />
            {connectionStatus === "connecting" ? "Starting…" : "Reconnect"}
          </button>
        )}
      </div>
    </header>
  );
}
