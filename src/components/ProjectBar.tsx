import React, { useRef, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  Folder,
  FolderOpen,
  FolderPlus,
  GitBranch,
  GitFork,
  Plus,
  X,
} from "lucide-react";
import { isSentToModel, useApp } from "../store/useAppStore";
import { gitCheckoutBranch, gitListBranches } from "../lib/tauri";
import { baseName } from "../lib/format";
import { CODE_INPUT, isImeKey } from "../lib/input";
import { projectKey } from "../lib/projects";
import type { GitBranchInfo } from "../types/omp";
import { MenuFooter, MenuHeading, MenuItem, PopoverPanel, useDismiss } from "./Popover";

const CHIP =
  "inline-flex h-7 min-w-0 max-w-full items-center gap-1.5 rounded-lg px-2 text-caption transition-colors";
const QUIET =
  "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]";

/** Where the session works: its folder, branch and worktree, and what the project tells omp. */
export function ProjectBar() {
  const {
    activeTab,
    activeWorkspace,
    workspaces,
    selectWorkspace,
    addWorkspaceViaDialog,
    removeWorkspace,
    addSessionDir,
    removeSessionDir,
    connectionStatus,
    gitStatus,
    refreshGitStatus,
    project,
    updateProject,
    setWorktreeBase,
    openSettings,
    setInspectorOpen,
    setInspectorTab,
  } = useApp();
  const [open, setOpen] = useState<"folder" | "branch" | null>(null);
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  useDismiss(barRef, open !== null, () => setOpen(null));

  const started = activeTab.entries.some(isSentToModel);
  const root = activeTab.projectRoot ?? activeWorkspace;
  const inWorktree = projectKey(root) !== projectKey(activeWorkspace);
  const isolated = Boolean(project.worktree) && !started && !inWorktree;
  const branch = (isolated && activeTab.worktreeBase) || gitStatus.branch;

  const openBranches = async () => {
    if (started || inWorktree) {
      setInspectorTab("changes");
      setInspectorOpen(true);
      return;
    }
    setError(null);
    setFilter("");
    setOpen((cur) => (cur === "branch" ? null : "branch"));
    setBranches(await gitListBranches(activeWorkspace).catch(() => []));
  };

  const pickBranch = async (name: string, create = false) => {
    if (isolated && !create) {
      setWorktreeBase(name);
      setOpen(null);
      return;
    }
    try {
      await gitCheckoutBranch(activeWorkspace, name, create);
      setWorktreeBase(undefined);
      await refreshGitStatus();
      setOpen(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const query = filter.trim();
  const shown = branches.filter((b) => b.name.toLowerCase().includes(query.toLowerCase()));
  const canCreate = query !== "" && !branches.some((b) => b.name === query);

  return (
    <div ref={barRef} className="flex flex-wrap items-center gap-1 px-1 pt-1">
      <div className="relative min-w-0">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open === "folder"}
          title={activeWorkspace}
          onClick={() => setOpen((cur) => (cur === "folder" ? null : "folder"))}
          className={`${CHIP} ${started ? QUIET : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"}`}
        >
          <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.65} />
          <span className="max-w-[180px] truncate">{root && root !== "." ? baseName(root) : "Choose a folder"}</span>
          {activeTab.extraDirs.length > 0 && (
            <span className="text-[var(--text-muted)]">+{activeTab.extraDirs.length}</span>
          )}
          <ChevronDown className="h-3 w-3 shrink-0 opacity-60" strokeWidth={1.7} />
        </button>

        {open === "folder" && (
          <PopoverPanel className="w-80 p-1">
            <MenuHeading>{started ? "Start a new session in" : "Work in"}</MenuHeading>
            {workspaces.map((path) => {
              const current = projectKey(path) === projectKey(activeWorkspace);
              return (
                <div key={path} className="group relative">
                  <MenuItem
                    icon={Folder}
                    label={baseName(path)}
                    detail={path}
                    title={path}
                    checked={current && !started}
                    disabled={current && started}
                    onSelect={() => {
                      setOpen(null);
                      if (!current) void selectWorkspace(path);
                    }}
                  />
                  {!current && (
                    <button
                      type="button"
                      aria-label={`Forget ${baseName(path)}`}
                      title="Remove from this list. The folder itself is kept."
                      onClick={() => removeWorkspace(path)}
                      className="absolute top-1/2 right-1.5 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md bg-[var(--bg-elevated)] text-[var(--text-muted)] opacity-0 group-hover:opacity-100 hover:text-[var(--text-primary)] focus-visible:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
            {activeTab.extraDirs.length > 0 && <MenuHeading>Also in this session</MenuHeading>}
            {activeTab.extraDirs.map((dir) => (
              <div key={dir} className="flex min-h-8 items-center gap-2 px-2 text-body" title={dir}>
                <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.65} />
                <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
                  {baseName(dir)}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${baseName(dir)} from this session`}
                  onClick={() => void removeSessionDir(dir)}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
            <MenuFooter>
              <MenuItem
                icon={FolderOpen}
                label="Open folder…"
                onSelect={() => {
                  setOpen(null);
                  void addWorkspaceViaDialog();
                }}
              />
              <MenuItem
                icon={FolderPlus}
                label="Add another folder to this session…"
                disabled={connectionStatus !== "ready"}
                onSelect={() => {
                  setOpen(null);
                  void addSessionDir();
                }}
              />
            </MenuFooter>
          </PopoverPanel>
        )}
      </div>

      {gitStatus.isGitRepo && branch && (
        <div className="relative min-w-0">
          <button
            type="button"
            aria-haspopup={started || inWorktree ? undefined : "menu"}
            aria-expanded={open === "branch"}
            title={
              started || inWorktree
                ? "Show changes"
                : isolated
                  ? "Branch the worktree starts from"
                  : "Switch branch"
            }
            onClick={() => void openBranches()}
            className={`${CHIP} ${QUIET}`}
          >
            <GitBranch className="h-3.5 w-3.5 shrink-0" strokeWidth={1.65} />
            <span className="max-w-[180px] truncate">{isolated ? `from ${branch}` : branch}</span>
            {gitStatus.files.length > 0 && !isolated && (
              <span className="tabular-nums" title="Changed files">
                {gitStatus.files.length} changed
              </span>
            )}
          </button>

          {open === "branch" && (
            <PopoverPanel className="w-72 p-1">
              <input
                data-item
                type="text"
                {...CODE_INPUT}
                value={filter}
                aria-label="Find a branch"
                placeholder={isolated ? "Find a branch" : "Find or create a branch"}
                onChange={(e) => {
                  setFilter(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || isImeKey(e)) return;
                  if (shown[0]) void pickBranch(shown[0].name);
                  else if (canCreate && !isolated) void pickBranch(query, true);
                }}
                className="sangi-quiet-focus mb-1 w-full rounded-lg bg-[var(--bg-surface-hover)] px-2 py-1.5 text-body text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
              />
              {error && (
                <p className="px-2 py-1 text-caption break-words text-[var(--status-red)]">{error}</p>
              )}
              {shown.map((b) => (
                <MenuItem
                  key={b.name}
                  label={b.name}
                  checked={b.name === branch}
                  onSelect={() => void pickBranch(b.name)}
                />
              ))}
              {canCreate && !isolated && (
                <MenuItem
                  icon={Plus}
                  label={`Create “${query}”`}
                  onSelect={() => void pickBranch(query, true)}
                />
              )}
              {shown.length === 0 && (isolated || !canCreate) && (
                <p className="px-2 py-2 text-caption text-[var(--text-muted)]">No branches found.</p>
              )}
            </PopoverPanel>
          )}
        </div>
      )}

      {inWorktree ? (
        <span className={`${CHIP} text-[var(--text-muted)]`} title={activeWorkspace}>
          <GitFork className="h-3.5 w-3.5 shrink-0" strokeWidth={1.65} />
          Worktree
        </span>
      ) : (
        gitStatus.isGitRepo &&
        !started && (
          <button
            type="button"
            role="switch"
            aria-checked={isolated}
            title="Work in a separate copy of the last commit, so your own files stay as they are. Remembered for this project."
            onClick={() => updateProject(root, { worktree: !project.worktree })}
            className={`${CHIP} ${
              isolated ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]" : QUIET
            }`}
          >
            <span
              className={`flex h-3.5 w-3.5 items-center justify-center rounded-[4px] border ${
                isolated
                  ? "border-transparent bg-[var(--accent-bg)] text-[var(--accent-fg)]"
                  : "border-[var(--border-strong)]"
              }`}
            >
              {isolated && (
                <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <path d="M2 5.2 4.2 7.4 8 3" />
                </svg>
              )}
            </span>
            Worktree
          </button>
        )
      )}

      <button
        type="button"
        title="Instructions and memory of this project"
        onClick={() => openSettings("project")}
        className={`${CHIP} ml-auto shrink-0 ${QUIET}`}
      >
        <BookOpen className="h-3.5 w-3.5" strokeWidth={1.65} />
        Project
      </button>
    </div>
  );
}
