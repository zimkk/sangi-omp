import React, { useRef, useState } from "react";
import { FolderOpen, House } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { getDefaultWorkspaceDir } from "../lib/tauri";
import { useCover } from "../lib/covers";
import { WorkingMark } from "./Activity";
import { SangiVoxelLogo } from "./SangiLogo";

/**
 * At the very first start no session runs until the user has said where. The home folder is never
 * taken unasked: a session looks through its folder, and home holds everything private.
 */
export function ProjectFolderGate() {
  const { activeTab, addWorkspaceViaDialog, selectWorkspace, ompDetectInfo } = useApp();
  const [error, setError] = useState<string | null>(null);
  const cover = useRef<HTMLDivElement>(null);
  const needed = !activeTab.cwd;
  useCover(cover, needed);
  if (!needed) return null;

  const choose = (open: () => Promise<void>) => {
    setError(null);
    open().catch((err) => setError(err instanceof Error ? err.message : String(err)));
  };

  return (
    <div
      ref={cover}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--bg-canvas)]/95 p-6 backdrop-blur-md"
    >
      <div
        style={{ boxShadow: "var(--shadow-popover)" }}
        role="dialog" aria-modal="true" aria-labelledby="folder-title"
        className="max-h-full w-full max-w-[540px] overflow-auto rounded-[24px] border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
      >
        <div className="flex flex-col items-center px-6 pt-7 pb-6 text-center">
          <SangiVoxelLogo className="mb-3.5 h-12 w-12" animated />
          <h2 id="folder-title" className="text-xl font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
            Choose a project folder
          </h2>
          <p className="mt-1.5 max-w-[420px] text-body leading-relaxed text-[var(--text-secondary)]">
            Sangi reads and changes files in the folder you choose. You can open other folders at any time.
          </p>
          <button
            type="button"
            autoFocus
            onClick={() => choose(addWorkspaceViaDialog)}
            className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-bg)] px-3.5 py-2 text-body font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            Choose a folder…
          </button>
          {!ompDetectInfo && (
            <p role="status" className="mt-4 inline-flex items-center gap-1.5 text-caption text-[var(--text-muted)]">
              <WorkingMark className="h-2.5 w-2.5" />
              Getting Sangi ready…
            </p>
          )}
        </div>

        {error && (
          <div role="alert" className="mx-6 mb-4 rounded-lg border border-[var(--status-red)]/30 bg-[var(--status-red-bg)] px-3 py-2 text-caption text-[var(--status-red)]">
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-6 py-3.5">
          <span className="text-caption text-[var(--text-muted)]">No project yet?</span>
          <button
            type="button"
            title="Sangi can then read everything in your home folder"
            onClick={() => choose(async () => selectWorkspace(await getDefaultWorkspaceDir()))}
            className="inline-flex items-center gap-1.5 text-caption text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <House className="h-3.5 w-3.5" />
            Use my home folder
          </button>
        </div>
      </div>
    </div>
  );
}
