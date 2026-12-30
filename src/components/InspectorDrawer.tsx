import React, { useCallback, useEffect, useRef, useState } from "react";
import { CodePreview } from "./CodePreview";
import { PopoverPanel, useDismiss } from "./Popover";
import {
  Archive,
  Bot,
  ListChecks,
  ChartNoAxesColumn,
  ArrowDown,
  ArrowUp,
  AtSign,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  FileCode,
  GitBranch,
  GitCommitHorizontal,
  History,
  Loader2,
  Minus,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { useApp, type InspectorTab } from "../store/useAppStore";
import { shortcut } from "../lib/platform";
import { CODE_INPUT } from "../lib/input";
import {
  getGitDiff,
  gitCheckoutBranch,
  gitCommit,
  gitCommitDiff,
  gitDiscardFile,
  gitListBranches,
  gitPull,
  gitPush,
  gitRecentCommits,
  gitStageAll,
  gitStageFile,
  gitStash,
  gitUnstageAll,
  gitUnstageFile,
  listWorkspaceArtifacts,
  readWorkspaceFile,
  searchWorkspaceFiles,
  writeWorkspaceFile,
} from "../lib/tauri";
import { projectFolder } from "../lib/projects";
import { AgentsTab, useWatched } from "./AgentsTab";
import { DiffView } from "./DiffView";
import { MarkdownView } from "./MarkdownView";
import { summarize } from "../lib/subagents";
import { baseName, formatCost, formatRelativeTime, formatTokens } from "../lib/format";
import type {
  ArtifactDoc,
  FileContentResult,
  GitBranchInfo,
  GitCommitSummary,
  WorkspaceFileEntry,
} from "../types/omp";

/** What is written here and not saved yet, by folder: the drawer is gone from the page while closed. */
const commitDrafts = new Map<string, string>();
const planDrafts = new Map<string, { doc: ArtifactDoc; text: string }>();

export function InspectorDrawer() {
  const {
    tabs,
    inspectorTab,
    setInspectorTab,
    setInspectorOpen,
    activeWorkspace,
    gitStatus,
    refreshGitStatus,
    sessionStats,
    ompState,
    todoPhases,
    checkpoints,
    rewindToCheckpoint,
    rpcLog,
    clearRpcLog,
    insertIntoComposer,
    sendPrompt,
    setPermissionMode,
  } = useApp();

  // VS Code-grade Source Control state
  const [selectedDiffTarget, setSelectedDiffTarget] = useState<
    { kind: "all" } | { kind: "file"; path: string } | { kind: "commit"; sha: string }
  >({ kind: "all" });
  const [diffText, setDiffText] = useState("");
  const [loadingDiff, setLoadingDiff] = useState(false);
  const [commitMessage, setCommitMessage] = useState(() => commitDrafts.get(activeWorkspace) ?? "");
  const writeCommitMessage = (text: string) => {
    commitDrafts.set(activeWorkspace, text);
    setCommitMessage(text);
  };
  const [gitFeedback, setGitFeedback] = useState<string | null>(null);
  const [gitBusy, setGitBusy] = useState(false);
  const [folderToDelete, setFolderToDelete] = useState<string | null>(null);
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [branchMenuOpen, setBranchMenuOpen] = useState(false);
  const branchMenuRef = useRef<HTMLDivElement>(null);
  useDismiss(branchMenuRef, branchMenuOpen, () => setBranchMenuOpen(false));
  const [newBranchInput, setNewBranchInput] = useState("");
  const [commits, setCommits] = useState<GitCommitSummary[]>([]);
  const [commitsOpen, setCommitsOpen] = useState(false);

  // Plan & Artifacts state
  const [artifacts, setArtifacts] = useState<ArtifactDoc[]>([]);
  const [planDraft] = useState(() => planDrafts.get(activeWorkspace));
  const [selectedArtifact, setSelectedArtifact] = useState<ArtifactDoc | null>(planDraft?.doc ?? null);
  const [editingArtifact, setEditingArtifact] = useState(planDraft !== undefined);
  const [artifactDraft, setArtifactDraft] = useState(planDraft?.text ?? "");

  // Files state
  const [fileQuery, setFileQuery] = useState("");
  const [files, setFiles] = useState<WorkspaceFileEntry[]>([]);
  const [previewFile, setPreviewFile] = useState<FileContentResult | null>(null);

  // Another project can have a new folder of the same name
  useEffect(() => setFolderToDelete(null), [activeWorkspace]);

  const loadGitExtras = useCallback(async () => {
    if (!activeWorkspace || !gitStatus.isGitRepo) {
      setBranches([]);
      setCommits([]);
      return;
    }
    const [br, cm] = await Promise.all([
      gitListBranches(activeWorkspace).catch(() => []),
      gitRecentCommits(activeWorkspace, 15).catch(() => []),
    ]);
    setBranches(br);
    setCommits(cm);
  }, [activeWorkspace, gitStatus.isGitRepo]);

  useEffect(() => {
    if (inspectorTab === "changes") void loadGitExtras();
  }, [inspectorTab, loadGitExtras, gitStatus.branch]);

  useEffect(() => {
    if (inspectorTab !== "changes" || !activeWorkspace) return;
    let active = true;
    setLoadingDiff(true);
    const loader =
      selectedDiffTarget.kind === "commit"
        ? gitCommitDiff(activeWorkspace, selectedDiffTarget.sha)
        : getGitDiff(
            activeWorkspace,
            selectedDiffTarget.kind === "file" ? selectedDiffTarget.path : undefined
          );
    loader
      .then((txt) => {
        if (active) setDiffText(txt);
      })
      .catch(() => {
        if (active) setDiffText("");
      })
      .finally(() => {
        if (active) setLoadingDiff(false);
      });
    return () => {
      active = false;
    };
  }, [inspectorTab, activeWorkspace, selectedDiffTarget, gitStatus]);

  const loadArtifacts = useCallback(async () => {
    if (!activeWorkspace) return;
    const docs = await listWorkspaceArtifacts(activeWorkspace);
    setArtifacts(docs);
    setSelectedArtifact((prev) => {
      if (prev) {
        const updated = docs.find((d) => d.relativePath === prev.relativePath);
        if (updated) return updated;
        // Its text must not be saved to another file
        if (planDrafts.has(activeWorkspace)) return prev;
      }
      return docs[0] ?? null;
    });
  }, [activeWorkspace]);

  useEffect(() => {
    if (inspectorTab === "plan") void loadArtifacts();
  }, [inspectorTab, loadArtifacts]);

  useEffect(() => {
    if (inspectorTab !== "files" || !activeWorkspace) return;
    let active = true;
    searchWorkspaceFiles(activeWorkspace, fileQuery, 80)
      .then((res) => {
        if (active) setFiles(res);
      })
      .catch(() => {
        if (active) setFiles([]);
      });
    return () => {
      active = false;
    };
  }, [inspectorTab, activeWorkspace, fileQuery]);

  const runGitAction = async (label: string, fn: () => Promise<unknown>) => {
    setGitBusy(true);
    setGitFeedback(null);
    try {
      await fn();
      await refreshGitStatus();
      await loadGitExtras();
      setGitFeedback(label);
      setTimeout(() => setGitFeedback(null), 2400);
    } catch (err) {
      setGitFeedback(err instanceof Error ? err.message : String(err));
      // It can have done a part, or failed because the list was out of date
      void refreshGitStatus().catch(() => {});
    } finally {
      setGitBusy(false);
    }
  };

  const handleCommit = async () => {
    if (!commitMessage.trim()) return;
    await runGitAction("Committed", async () => {
      await gitCommit(activeWorkspace, commitMessage.trim());
      writeCommitMessage("");
    });
  };

  const openFilePreview = async (rel: string) => {
    if (!activeWorkspace) return;
    try {
      setPreviewFile(await readWorkspaceFile(activeWorkspace, rel));
    } catch {
      setPreviewFile(null);
    }
  };

  const stagedFiles = gitStatus.files.filter((f) => f.staged);
  const unstagedFiles = gitStatus.files.filter((f) => f.unstaged ?? !f.staged);
  const flatTodos = todoPhases.flatMap((phase) =>
    (phase.tasks ?? []).map((t) => ({
      phase: phase.name || phase.title || "",
      label: t.content || t.title || "",
      status: t.status || "pending",
    }))
  );

  // Of what is on screen, as in the tab itself
  const watched = useWatched();
  const runningAgents = (watched ? [watched] : tabs).reduce((sum, t) => sum + summarize(t.subagents).running, 0);
  const shownFolder = inspectorTab === "agents" ? (watched?.cwd ?? "") : activeWorkspace;
  const icons = { changes: GitBranch, plan: ListChecks, files: FileCode, agents: Bot, session: ChartNoAxesColumn };
  const navTabs: Array<{ id: InspectorTab; label: string; badge?: number }> = [
    { id: "changes", label: "Git", badge: gitStatus.files.length || undefined },
    { id: "plan", label: "Plan" },
    { id: "files", label: "Files" },
    { id: "agents", label: "Agents", badge: runningAgents || undefined },
    { id: "session", label: "Session" },
  ];

  return (
    <aside aria-label="Inspector" className="sangi-inspector flex h-full w-full flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-rail)]">
      <div className="flex shrink-0 flex-col-reverse border-b border-[var(--border-subtle)] px-3 pb-3">
        <nav aria-label="Inspector views" className="grid grid-cols-5 gap-1">
          {navTabs.map((t) => {
            const active = inspectorTab === t.id;
            const Icon = icons[t.id];
            return (
              <button
                key={t.id}
                type="button"
                aria-pressed={active}
                onClick={() => setInspectorTab(t.id)}
                className={`relative flex min-w-0 flex-col items-center gap-1 rounded-xl py-2 text-caption transition ${
                  active
                    ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon aria-hidden="true" className="size-4" strokeWidth={1.65} />
                <span>{t.label}</span>
                {t.badge !== undefined && (
                  <span className="absolute top-0 right-0 rounded-full bg-[var(--accent-bg)] px-1 text-micro font-medium tabular-nums text-[var(--accent-fg)]">
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex h-12 items-center gap-1">
          <h2 className="mr-auto flex min-w-0 items-baseline gap-2 text-lead font-semibold" title={shownFolder}>
            <span className="truncate">
              {shownFolder ? baseName(projectFolder(shownFolder)) : inspectorTab === "agents" ? "Agents" : "Workspace"}
            </span>
            {inspectorTab !== "changes" && shownFolder !== projectFolder(shownFolder) && (
              <span className="shrink-0 text-caption font-normal text-[var(--text-muted)]">separate copy</span>
            )}
          </h2>
          {inspectorTab === "changes" && gitStatus.isGitRepo && (
            <>
              <button
                type="button"
                disabled={gitBusy}
                onClick={() => void runGitAction("Pulled", () => gitPull(activeWorkspace))}
                title="Git Pull"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <ArrowDown className="h-3.5 w-3.5" strokeWidth={1.65} />
              </button>
              <button
                type="button"
                disabled={gitBusy}
                onClick={() => void runGitAction("Pushed", () => gitPush(activeWorkspace))}
                title="Git Push"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <ArrowUp className="h-3.5 w-3.5" strokeWidth={1.65} />
              </button>
              <button
                type="button"
                disabled={gitBusy}
                onClick={() => void runGitAction("Stashed", () => gitStash(activeWorkspace, false))}
                title="Git Stash"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <Archive className="h-3.5 w-3.5" strokeWidth={1.65} />
              </button>
              <button
                type="button"
                onClick={() => {
                  void refreshGitStatus();
                  void loadGitExtras();
                }}
                title="Refresh"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <RefreshCw
                  className={`h-3 w-3 ${loadingDiff || gitBusy ? "animate-spin" : ""}`}
                  strokeWidth={1.65}
                />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setInspectorOpen(false)}
            title={`Close inspector (${shortcut("⌘I")})`}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.65} />
          </button>
        </div>
      </div>

      {/* 1. VS CODE-GRADE GIT SOURCE CONTROL */}
      {inspectorTab === "changes" && (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {gitStatus.error ? (
            <div role="status" className="m-auto flex flex-col items-center gap-3 p-8 text-center text-body text-[var(--text-muted)]">
              <GitBranch className="size-7" strokeWidth={1.5} />
              <h3 className="text-lead font-medium text-[var(--text-primary)]">Changes cannot be shown</h3>
              <p className="max-w-full select-text whitespace-pre-line break-words">{gitStatus.error}</p>
              <button
                type="button"
                onClick={() => void refreshGitStatus()}
                className="rounded-lg border border-[var(--border-default)] px-3 py-1.5 text-body text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
              >
                Try again
              </button>
            </div>
          ) : !gitStatus.isGitRepo ? (
            <div className="m-auto flex flex-col items-center gap-3 p-8 text-center text-body text-[var(--text-muted)]">
              <GitBranch className="size-7" strokeWidth={1.5} />
              <h3 className="text-lead font-medium text-[var(--text-primary)]">No repository here</h3>
              Open a Git project to review changes and commit files.
            </div>
          ) : (
            <>
              {/* Branch switcher bar */}
              <div className="relative flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2">
                <div ref={branchMenuRef} className="relative min-w-0">
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={branchMenuOpen}
                    onClick={() => setBranchMenuOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 font-mono text-caption text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                  >
                    <GitBranch className="h-3.5 w-3.5 text-[var(--text-muted)]" strokeWidth={1.65} />
                    <span className="max-w-[170px] truncate">{gitStatus.branch || "HEAD"}</span>
                    <ChevronDown className="h-3 w-3 text-[var(--text-muted)]" />
                  </button>
                  {branchMenuOpen && (
                    <PopoverPanel className="w-64 p-2">
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!newBranchInput.trim()) return;
                          void runGitAction(`Checked out ${newBranchInput}`, () =>
                            gitCheckoutBranch(activeWorkspace, newBranchInput.trim(), true)
                          );
                          setNewBranchInput("");
                          setBranchMenuOpen(false);
                        }}
                        className="mb-2 flex gap-1"
                      >
                        <input
                          data-item
                          type="text"
                          {...CODE_INPUT}
                          value={newBranchInput}
                          onChange={(e) => setNewBranchInput(e.target.value)}
                          placeholder="Create branch…"
                          className="min-w-0 flex-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2 py-1 font-mono text-caption text-[var(--text-primary)] outline-none"
                        />
                        <button
                          type="submit"
                          className="rounded-md bg-[var(--accent-bg)] px-2 py-1 text-caption font-medium text-[var(--accent-fg)]"
                        >
                          New
                        </button>
                      </form>
                      <div className="space-y-0.5">
                        {branches.map((br) => (
                          <button
                            key={br.name}
                            type="button"
                            data-item
                            onClick={() => {
                              setBranchMenuOpen(false);
                              if (!br.current) {
                                void runGitAction(`Switched to ${br.name}`, () =>
                                  gitCheckoutBranch(activeWorkspace, br.name, false)
                                );
                              }
                            }}
                            className={`mb-0.5 flex w-full items-center justify-between rounded-md px-2 py-1 text-left font-mono text-caption last:mb-0 ${
                              br.current
                                ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                                : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                            }`}
                          >
                            <span className="truncate">{br.name}</span>
                            {br.current && <Check className="h-3 w-3 text-[var(--status-green)]" />}
                          </button>
                        ))}
                      </div>
                    </PopoverPanel>
                  )}
                </div>

                <div className="flex items-center gap-2 font-mono text-caption text-[var(--text-muted)]">
                  {gitStatus.ahead > 0 && <span>↑{gitStatus.ahead}</span>}
                  {gitStatus.behind > 0 && <span>↓{gitStatus.behind}</span>}
                  <button
                    type="button"
                    onClick={() => void runGitAction("Popped stash", () => gitStash(activeWorkspace, true))}
                    className="rounded px-1.5 py-0.5 text-micro hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    Pop stash
                  </button>
                </div>
              </div>

              {/* Commit composer */}
              <div className="border-b border-[var(--border-subtle)] p-2.5">
                <textarea
                  rows={2}
                  value={commitMessage}
                  onChange={(e) => writeCommitMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void handleCommit();
                    }
                  }}
                  placeholder={`Commit message (${shortcut("⌘Enter")})`}
                  className="w-full resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-body text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:border-[var(--border-strong)]"
                />
                <div className="mt-1.5 flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={gitBusy || !commitMessage.trim() || stagedFiles.length === 0}
                    onClick={() => void handleCommit()}
                    className="flex-1 rounded-lg bg-[var(--accent-bg)] py-1.5 text-caption font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-35"
                  >
                    Commit ({stagedFiles.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => void sendPrompt("/commit")}
                    title="Let Sangi write the message and commit (/commit)"
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-caption text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Sparkles className="h-3 w-3" strokeWidth={1.65} />
                    AI Commit
                  </button>
                </div>
                {gitFeedback && (
                  <div className="mt-1.5 max-h-24 overflow-y-auto whitespace-pre-line break-words font-mono text-micro text-[var(--text-secondary)]">
                    {gitFeedback}
                  </div>
                )}
              </div>

              {/* Staged & Unstaged lists + Commits */}
              <div className="max-h-56 shrink-0 space-y-2 overflow-y-auto border-b border-[var(--border-subtle)] p-2">
                {gitStatus.files.length === 0 ? (
                  <div className="py-3 text-center text-caption text-[var(--text-muted)]">
                    Working tree clean
                  </div>
                ) : (
                  <>
                    {stagedFiles.length > 0 && (
                      <div>
                        <div className="mb-1 flex items-center justify-between px-1.5">
                          <span className="text-micro font-medium text-[var(--status-green)]">
                            Staged ({stagedFiles.length})
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void runGitAction("Unstaged all", () => gitUnstageAll(activeWorkspace))
                            }
                            title="Unstage all"
                            className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                        </div>
                        {stagedFiles.map((f) => {
                          const active =
                            selectedDiffTarget.kind === "file" &&
                            selectedDiffTarget.path === f.path;
                          return (
                            <div
                              key={`staged-${f.path}`}
                              className={`group flex items-center justify-between gap-1 rounded-md px-2 py-1 font-mono text-caption ${
                                active
                                  ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedDiffTarget({ kind: "file", path: f.path })
                                }
                                className="min-w-0 flex-1 truncate text-left"
                              >
                                {f.path}
                              </button>
                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void runGitAction(`Unstaged ${f.path}`, () =>
                                      gitUnstageFile(activeWorkspace, f.path)
                                    )
                                  }
                                  title="Unstage"
                                  className="hidden rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] group-hover:block"
                                >
                                  <Minus className="h-3 w-3" />
                                </button>
                                <span
                                  className="text-micro font-semibold uppercase"
                                  style={{ color: "var(--status-green)" }}
                                >
                                  {f.status.charAt(0)}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div>
                      <div className="mb-1 flex items-center justify-between px-1.5">
                        <span className="text-micro font-medium text-[var(--text-muted)]">
                          Changes ({unstagedFiles.length})
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedDiffTarget({ kind: "all" })}
                            className="rounded px-1.5 text-micro text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                          >
                            All
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void runGitAction("Staged all", () => gitStageAll(activeWorkspace))
                            }
                            title="Stage all"
                            className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {unstagedFiles.map((f) => {
                        const active =
                          selectedDiffTarget.kind === "file" && selectedDiffTarget.path === f.path;
                        const color =
                          f.status === "untracked" || f.status === "added"
                            ? "var(--status-green)"
                            : f.status === "deleted"
                              ? "var(--status-red)"
                              : "var(--status-amber)";
                        const discard = () => {
                          setFolderToDelete(null);
                          void runGitAction(`Discarded ${f.path}`, () =>
                            gitDiscardFile(activeWorkspace, f.path, f.status === "untracked")
                          );
                        };
                        if (folderToDelete === f.path) {
                          return (
                            <div
                              key={`unstaged-${f.path}`}
                              role="alertdialog"
                              aria-label="Delete a new folder"
                              className="rounded-md bg-[var(--bg-surface-hover)] px-2 py-1.5 text-caption text-[var(--text-secondary)]"
                            >
                              <p className="break-words">
                                Delete the new folder <span className="font-mono">{f.path}</span> and
                                the files in it? This cannot be undone.
                              </p>
                              <div className="mt-1.5 flex gap-3">
                                <button
                                  type="button"
                                  onClick={() => setFolderToDelete(null)}
                                  className="hover:text-[var(--text-primary)]"
                                >
                                  Keep it
                                </button>
                                <button
                                  type="button"
                                  onClick={discard}
                                  className="text-[var(--status-red)]"
                                >
                                  Delete
                                </button>
                              </div>
                            </div>
                          );
                        }
                        return (
                          <div
                            key={`unstaged-${f.path}`}
                            className={`group flex items-center justify-between gap-1 rounded-md px-2 py-1 font-mono text-caption ${
                              active
                                ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                                : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedDiffTarget({ kind: "file", path: f.path })}
                              className="min-w-0 flex-1 truncate text-left"
                            >
                              {f.path}
                            </button>
                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                // A new folder is listed as one entry, however much is in it
                                onClick={() =>
                                  f.path.endsWith("/") ? setFolderToDelete(f.path) : discard()
                                }
                                title="Discard changes"
                                className="hidden rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--status-red)] group-hover:block"
                              >
                                <Undo2 className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void runGitAction(`Staged ${f.path}`, () =>
                                    gitStageFile(activeWorkspace, f.path)
                                  )
                                }
                                title="Stage"
                                className="hidden rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] group-hover:block"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                              <span
                                className="text-micro font-semibold uppercase"
                                style={{ color }}
                              >
                                {f.status === "untracked" ? "U" : f.status.charAt(0)}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}

                {commits.length > 0 && (
                  <div className="border-t border-[var(--border-subtle)] pt-1.5">
                    <button
                      type="button"
                      onClick={() => setCommitsOpen((v) => !v)}
                      className="flex w-full items-center gap-1.5 px-1.5 py-0.5 text-micro font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      <ChevronRight
                        className={`h-3 w-3 transition-transform ${commitsOpen ? "rotate-90" : ""}`}
                      />
                      <GitCommitHorizontal className="h-3 w-3" />
                      <span>Commits ({commits.length})</span>
                    </button>
                    {commitsOpen && (
                      <div className="mt-1 space-y-0.5">
                        {commits.map((c) => {
                          const active =
                            selectedDiffTarget.kind === "commit" &&
                            selectedDiffTarget.sha === c.sha;
                          return (
                            <button
                              key={c.sha}
                              type="button"
                              onClick={() =>
                                setSelectedDiffTarget({ kind: "commit", sha: c.sha })
                              }
                              className={`flex w-full flex-col rounded-md px-2 py-1 text-left transition ${
                                active
                                  ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                              }`}
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-micro text-[var(--status-blue)]">
                                  {c.sha}
                                </span>
                                <span className="truncate text-caption">{c.subject}</span>
                              </div>
                              <div className="text-micro text-[var(--text-muted)]">
                                {c.author} · {c.relativeTime}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="min-h-40 flex-1 overflow-auto p-2.5">
                <DiffView diff={diffText} maxHeight="100%" />
              </div>
            </>
          )}
        </div>
      )}

      {/* 2. PLAN & ARTIFACTS TAB */}
      {inspectorTab === "plan" && (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {flatTodos.length > 0 && (
            <div className="max-h-44 shrink-0 overflow-y-auto border-b border-[var(--border-subtle)] p-3">
              <div className="mb-2 flex items-center justify-between text-caption font-medium text-[var(--text-muted)]">
                <span>Checklist</span>
                <span className="tabular-nums font-mono">
                  {flatTodos.filter((t) => t.status === "completed").length}/{flatTodos.length}
                </span>
              </div>
              <div className="space-y-1.5">
                {flatTodos.map((t, idx) => (
                  <div key={idx} className="flex items-start gap-2 text-body">
                    {t.status === "completed" ? (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-green)]" />
                    ) : t.status === "in_progress" ? (
                      <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-[var(--status-amber)]" />
                    ) : (
                      <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    )}
                    <span
                      className={
                        t.status === "completed"
                          ? "text-[var(--text-muted)] line-through"
                          : "text-[var(--text-primary)]"
                      }
                    >
                      {t.label}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-2.5 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
              {artifacts.map((doc) => {
                const active = selectedArtifact?.relativePath === doc.relativePath;
                return (
                  <button
                    key={doc.relativePath}
                    type="button"
                    onClick={() => {
                      planDrafts.delete(activeWorkspace);
                      setSelectedArtifact(doc);
                      setEditingArtifact(false);
                    }}
                    className={`shrink-0 rounded-md px-2 py-1 font-mono text-caption transition ${
                      active
                        ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {doc.relativePath}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => void loadArtifacts()}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)]"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          </div>

          <div className="min-h-40 flex-1 overflow-y-auto p-3.5">
            {selectedArtifact ? (
              <div className="flex h-full flex-col">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-body font-medium text-[var(--text-primary)]">
                    {selectedArtifact.title}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {editingArtifact ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await writeWorkspaceFile(
                            activeWorkspace,
                            selectedArtifact.relativePath,
                            artifactDraft
                          );
                          planDrafts.delete(activeWorkspace);
                          setEditingArtifact(false);
                          await loadArtifacts();
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-bg)] px-2 py-1 text-caption font-medium text-[var(--accent-fg)]"
                      >
                        <Save className="h-3 w-3" />
                        Save
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setArtifactDraft(selectedArtifact.content);
                          setEditingArtifact(true);
                        }}
                        className="rounded-md px-2 py-1 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        Edit
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setPermissionMode("auto_edits");
                        void sendPrompt(
                          `Proceed and implement the plan in @${selectedArtifact.relativePath}. Verify all changes before finishing.`
                        );
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-bg)] px-2.5 py-1 text-caption font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                    >
                      <Play className="h-3 w-3" />
                      Approve & Run
                    </button>
                  </div>
                </div>

                {editingArtifact ? (
                  <textarea
                    value={artifactDraft}
                    onChange={(e) => {
                      planDrafts.set(activeWorkspace, { doc: selectedArtifact, text: e.target.value });
                      setArtifactDraft(e.target.value);
                    }}
                    className="min-h-0 flex-1 w-full resize-none rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-3 font-mono text-body text-[var(--text-primary)] outline-none"
                  />
                ) : (
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
                    <MarkdownView content={selectedArtifact.content} />
                  </div>
                )}
              </div>
            ) : (
              <div className="py-14 text-center text-body text-[var(--text-muted)]">
                No PLAN.md or saved artifacts yet.
              </div>
            )}
          </div>
        </div>
      )}

      {/* 3. FILES TAB */}
      {inspectorTab === "files" && (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="border-b border-[var(--border-subtle)] p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                {...CODE_INPUT}
                value={fileQuery}
                onChange={(e) => setFileQuery(e.target.value)}
                aria-label="Search workspace files"
                placeholder="Search workspace files"
                className="w-full rounded-lg bg-[var(--bg-surface-hover)] py-1.5 pr-2.5 pl-8 text-body text-[var(--text-primary)] outline-none focus:ring-1 focus:ring-[var(--border-default)]"
              />
            </div>
          </div>

          <div className="max-h-[max(38%,8rem)] shrink-0 space-y-0.5 overflow-y-auto border-b border-[var(--border-subtle)] p-2">
            {files.map((file) => {
              const active = previewFile?.relativePath === file.relativePath;
              return (
                <div
                  key={file.relativePath}
                  className={`group flex items-center justify-between gap-1 rounded-md px-2 py-1 font-mono text-caption ${
                    active
                      ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void openFilePreview(file.relativePath)}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                  >
                    <FileCode className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.65} />
                    <span className="truncate">{file.relativePath}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => insertIntoComposer(`@${file.relativePath}`)}
                    title="Mention in composer"
                    className="hidden rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] group-hover:block"
                  >
                    <AtSign className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>

          <div className="min-h-40 flex-1 overflow-auto p-2.5">
            {previewFile ? (
              <div className="flex h-full flex-col overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)]">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-2.5 py-1.5 font-mono text-caption text-[var(--text-muted)]">
                  <span className="truncate">{previewFile.relativePath}</span>
                  <span className="shrink-0 tabular-nums">{previewFile.lineCount}L</span>
                </div>
                <pre className="m-0 flex-1 overflow-auto p-3 font-mono text-caption leading-[1.55]">
                  <CodePreview code={previewFile.content} />
                </pre>
              </div>
            ) : (
              <div className="py-12 text-center text-body text-[var(--text-muted)]">
                <FileCode className="mx-auto mb-3 size-7" strokeWidth={1.5} />
                {fileQuery && !files.length ? "No matching files" : "Select a file to preview"}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 4. SESSION TELEMETRY, COMPACTION & CHECKPOINTS */}
      {inspectorTab === "agents" && <AgentsTab />}

      {inspectorTab === "session" && (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
              <div className="text-caption text-[var(--text-muted)]">Tokens</div>
              <div className="mt-1 tabular-nums text-xl font-semibold text-[var(--text-primary)]">
                {formatTokens(sessionStats?.tokens.total)}
              </div>
              <div className="mt-0.5 font-mono text-micro text-[var(--text-muted)]">
                in {formatTokens(sessionStats?.tokens.input)} · out{" "}
                {formatTokens(sessionStats?.tokens.output)}
              </div>
            </div>

            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
              <div className="text-caption text-[var(--text-muted)]">Cost</div>
              <div className="mt-1 tabular-nums text-xl font-semibold text-[var(--text-primary)]">
                {formatCost(sessionStats?.cost)}
              </div>
              <div className="mt-0.5 font-mono text-micro text-[var(--text-muted)]">
                cache {formatTokens(sessionStats?.tokens.cacheRead)}
              </div>
            </div>

            <div className="col-span-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
              <div className="flex items-center justify-between text-caption">
                <span className="text-[var(--text-muted)]">Context</span>
                <span className="tabular-nums font-mono text-[var(--text-primary)]">
                  {formatTokens(sessionStats?.contextUsage?.tokens)} /{" "}
                  {formatTokens(
                    sessionStats?.contextUsage?.contextWindow || ompState.model?.contextWindow
                  )}
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
                <div
                  className="h-full rounded-full bg-[var(--brand)] transition-all"
                  style={{
                    width: `${Math.min(100, Math.max(0, sessionStats?.contextUsage?.percent ?? 0))}%`,
                  }}
                />
              </div>
              <div className="mt-3 text-caption font-medium text-[var(--text-secondary)]">Compact conversation</div>
              <div className="mt-2 flex flex-wrap gap-1">
                {[
                  { label: "Soft", cmd: "/compact soft" },
                  { label: "Handoff", cmd: "/compact handoff" },
                  { label: "Shake", cmd: "/compact shake" },
                  { label: "Snapcompact", cmd: "/compact snapcompact" },
                ].map((c) => (
                  <button
                    key={c.cmd}
                    type="button"
                    onClick={() => void sendPrompt(c.cmd)}
                    className="rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-micro text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {checkpoints.length > 0 && (
            <div className="mt-3">
              <div className="mb-1 flex items-center gap-1.5 text-caption font-medium text-[var(--text-muted)]">
                <History className="h-3 w-3" />
                <span>Checkpoints ({checkpoints.length})</span>
              </div>
              <div className="max-h-28 space-y-0.5 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-1.5">
                {checkpoints.map((cp) => (
                  <div
                    key={cp.id}
                    className="flex items-center justify-between gap-2 rounded px-2 py-1 text-caption hover:bg-[var(--bg-surface-hover)]"
                  >
                    <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
                      <span className="mr-1.5 font-mono text-[var(--text-muted)]">
                        #{cp.turnIndex}
                      </span>
                      {cp.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => void rewindToCheckpoint(cp.id)}
                      title={`Rewind (${formatRelativeTime(cp.timestamp)})`}
                      className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-micro text-[var(--text-secondary)] hover:bg-[var(--bg-surface-active)] hover:text-[var(--text-primary)]"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      Rewind
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="mt-3 mb-1.5 flex items-center justify-between">
            <span className="text-caption font-medium text-[var(--text-muted)]">
              RPC wire log
            </span>
            <button
              type="button"
              onClick={clearRpcLog}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-caption text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <Trash2 className="h-3 w-3" />
              Clear
            </button>
          </div>

          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)] p-2 font-mono text-micro">
            {rpcLog.length === 0 ? (
              <div className="py-6 text-center text-[var(--text-muted)]">No frames yet</div>
            ) : (
              rpcLog.map((item) => (
                <details key={item.id} className="rounded px-1.5 py-0.5 hover:bg-[var(--bg-surface-hover)]">
                  <summary className="flex cursor-pointer items-center gap-2">
                    <span
                      className="w-6 shrink-0 text-micro uppercase"
                      style={{
                        color:
                          item.direction === "out"
                            ? "var(--status-blue)"
                            : item.direction === "stderr"
                              ? "var(--status-red)"
                              : "var(--status-green)",
                      }}
                    >
                      {item.direction}
                    </span>
                    <span className="truncate text-[var(--text-secondary)]">{item.summary}</span>
                  </summary>
                  <pre className="mt-1 max-h-32 overflow-auto whitespace-pre-wrap break-all text-micro text-[var(--text-muted)]">
                    {item.raw}
                  </pre>
                </details>
              ))
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
