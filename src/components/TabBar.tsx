import React, { useState } from "react";
import { GitBranch, Loader2, Plus, ShieldAlert, X } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { baseName } from "../lib/format";

export function TabBar() {
  const {
    tabs,
    activeTabId,
    switchTab,
    openNewTab,
    closeTab,
    createWorktreeAndOpenTab,
    gitStatus,
  } = useApp();

  const [wtPopover, setWtPopover] = useState(false);
  const [branchName, setBranchName] = useState("");
  const [creatingWt, setCreatingWt] = useState(false);
  const [wtError, setWtError] = useState<string | null>(null);

  const handleCreateWorktree = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!branchName.trim()) return;
    setCreatingWt(true);
    setWtError(null);
    try {
      await createWorktreeAndOpenTab(branchName.trim());
      setBranchName("");
      setWtPopover(false);
    } catch (err) {
      setWtError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingWt(false);
    }
  };

  return (
    <div className="relative flex h-9 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2">
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {tabs.map((tab) => {
          const active = tab.id === activeTabId;
          const streaming = Boolean(tab.ompState.isStreaming);
          const hasApproval = tab.pendingUiRequests.length > 0;
          return (
            <div
              key={tab.id}
              className={`group flex max-w-[230px] shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] transition ${
                active
                  ? "border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                  : "border-transparent text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60 hover:text-[var(--text-primary)]"
              }`}
            >
              <button
                type="button"
                onClick={() => switchTab(tab.id)}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
              >
                {hasApproval ? (
                  <ShieldAlert className="h-3 w-3 shrink-0 text-[var(--status-amber)]" />
                ) : streaming ? (
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[var(--status-blue)]" />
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
                    }}
                  />
                )}
                {tab.isWorktree && (
                  <GitBranch className="h-3 w-3 shrink-0 text-[var(--status-blue)]" />
                )}
                <span className="truncate font-medium">{tab.title}</span>
                <span className="hidden shrink-0 font-mono text-[10px] text-[var(--text-muted)] xl:inline">
                  {baseName(tab.cwd)}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void closeTab(tab.id)}
                title="Close tab (⌘W)"
                className="rounded p-0.5 text-[var(--text-muted)] opacity-0 transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] group-hover:opacity-100"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}

        <button
          type="button"
          onClick={() => void openNewTab()}
          title="New concurrent omp tab (⌘T)"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Quick Git Worktree launcher */}
      {gitStatus.isGitRepo && (
        <div className="relative ml-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              setWtError(null);
              setWtPopover((v) => !v);
            }}
            className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 font-mono text-[10.5px] text-[var(--text-secondary)] transition hover:border-[var(--border-default)] hover:text-[var(--text-primary)]"
          >
            <GitBranch className="h-3 w-3" />
            <span>+ Worktree</span>
          </button>

          {wtPopover && (
            <form
              onSubmit={handleCreateWorktree}
              className="absolute top-full right-0 z-40 mt-1.5 w-72 rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] p-3 shadow-2xl"
            >
              <div className="mb-1 text-[12px] font-medium text-[var(--text-primary)]">
                New isolated git worktree session
              </div>
              <p className="mb-2.5 text-[11px] text-[var(--text-muted)]">
                Spawns a parallel branch worktree + dedicated omp agent tab with zero file conflicts.
              </p>
              <input
                type="text"
                autoFocus
                value={branchName}
                onChange={(e) => setBranchName(e.target.value)}
                placeholder="feat/my-parallel-task"
                className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
              {wtError && (
                <div className="mt-1.5 font-mono text-[11px] text-[var(--status-red)]">
                  {wtError}
                </div>
              )}
              <div className="mt-2.5 flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setWtPopover(false)}
                  className="rounded-md border border-[var(--border-default)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingWt || !branchName.trim()}
                  className="rounded-md bg-[var(--accent-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-40"
                >
                  {creatingWt ? "Creating…" : "Launch tab"}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
