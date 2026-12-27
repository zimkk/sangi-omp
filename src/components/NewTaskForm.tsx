import React, { useState } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { RunPermissions } from "./RunPermissions";
import { useApp } from "../store/useAppStore";
import { ModelSelect, modelBadge } from "./AgentsPanel";

const MAX_ATTEMPTS = 4;

/** Starts a task in the background, on one model or on several to compare. */
export function NewTaskForm({ onClose }: { onClose: () => void }) {
  const { startTask, gitStatus, settings } = useApp();
  const [permissionMode, setPermissionMode] = useState(settings.defaultPermissionMode);
  const [prompt, setPrompt] = useState("");
  const [models, setModels] = useState<string[]>([]);
  const [isolated, setIsolated] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isRepo = gitStatus.isGitRepo;
  // Several attempts in one folder would overwrite each other
  const mustIsolate = models.length > 1;
  const uncommitted = gitStatus.files.length;

  const start = async () => {
    if (!prompt.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      await startTask({
        prompt: prompt.trim(),
        permissionMode,
        models: models.length > 0 ? models : [""],
        isolated: isRepo && (isolated || mustIsolate),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void start();
      }}
      className="max-h-full shrink-0 space-y-2.5 overflow-y-auto border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-3"
    >
      <textarea
        autoFocus
        rows={3}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void start();
        }}
        placeholder="Describe the task"
        className="w-full resize-y rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-2 text-body text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
      />
      <div className="flex flex-wrap items-center gap-1.5">
        <RunPermissions mode={permissionMode} onChange={setPermissionMode} />
        {models.map((m) => (
          <span
            key={m}
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] py-0.5 pr-1 pl-2 font-mono text-caption text-[var(--text-primary)]"
          >
            {modelBadge(m).name}
            <button
              type="button"
              aria-label={`Remove ${modelBadge(m).name}`}
              onClick={() => setModels(models.filter((x) => x !== m))}
              className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        {models.length < (isRepo ? MAX_ATTEMPTS : 1) && (
          <span className="flex w-56 items-center gap-1.5 text-[var(--text-muted)]">
            <Plus className="h-3 w-3 shrink-0" />
            <ModelSelect
              label={models.length === 0 ? "Default model" : "Compare with"}
              exclude={models}
              onPick={(m) => m && setModels([...models, m])}
            />
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-caption text-[var(--text-secondary)]">
        {isRepo ? (
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={isolated || mustIsolate}
              disabled={mustIsolate}
              onChange={(e) => setIsolated(e.target.checked)}
            />
            Work in a separate copy (git worktree)
          </label>
        ) : (
          <span className="text-[var(--text-muted)]">
            Comparing models needs a git repository; this folder is not one.
          </span>
        )}
        {isRepo && (isolated || mustIsolate) && uncommitted > 0 && (
          <span className="text-[var(--status-amber)]">
            Starts from your last commit, without your {uncommitted} uncommitted{" "}
            {uncommitted === 1 ? "file" : "files"}.
          </span>
        )}
        {error && <span className="text-[var(--status-red)]">{error}</span>}
        <span className="flex-1" />
        <button
          type="button"
          onClick={onClose}
          className="rounded-md px-2.5 py-1 hover:bg-[var(--bg-surface-hover)]"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={busy || !prompt.trim()}
          className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-3 py-1 font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-40"
        >
          {busy && <Loader2 className="h-3 w-3 animate-spin" />}
          {models.length > 1 ? `Start ${models.length} attempts` : "Start"}
        </button>
      </div>
    </form>
  );
}
