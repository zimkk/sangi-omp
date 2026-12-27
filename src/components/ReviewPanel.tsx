import React, { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, GitMerge, Loader2, Trash2 } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { splitDiff, sessionStage } from "../lib/orchestration";
import { getWorktreeDiff } from "../lib/tauri";
import type { SessionTab } from "../types/omp";
import { DiffView } from "./DiffView";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const GHOST =
  "inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-body text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40";
const PRIMARY =
  "inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-3 py-1 text-body font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-40";

/** The work of a worktree session: read it, ask for changes, then merge or discard it. */
export function ReviewPanel({ tab, onBack }: { tab: SessionTab; onBack: () => void }) {
  const { mergeSession, removeSessionWorktree, sendPromptTo } = useApp();
  const [diff, setDiff] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [merged, setMerged] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);

  const review = tab.review!;
  const target = review.mainBranch ?? "the main checkout";
  const working = sessionStage(tab) === "working" || sessionStage(tab) === "needs_you";

  useEffect(() => {
    let current = true;
    getWorktreeDiff(tab.cwd).then(
      (text) => current && setDiff(text),
      (err) => current && setNote({ text: errorText(err), bad: true })
    );
    return () => {
      current = false;
    };
  }, [review, tab.cwd]);

  const parts = useMemo(() => splitDiff(diff ?? ""), [diff]);
  const shown = parts.find((p) => p.path === selected) ?? parts[0];

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      await work();
    } catch (err) {
      setNote({ text: errorText(err), bad: true });
    } finally {
      setBusy(false);
    }
  };

  const merge = () =>
    act(async () => {
      const result = await mergeSession(tab.id);
      if (result.merged) {
        setMerged(true);
        setNote({ text: `Merged into ${target}.` });
      } else {
        setNote({
          text: `Not merged: ${result.conflicts.join(", ")} also changed in ${target}. Nothing was touched there. You can ask the agent to resolve it.`,
          bad: true,
        });
        setComment(
          `Merge ${target} into this branch and resolve the conflicts in ${result.conflicts.join(", ")}, keeping both sides' intent.`
        );
      }
    });

  const ask = () =>
    act(async () => {
      const text = comment.trim();
      const about = selected ? `About \`${selected}\`: ` : "";
      if (!(await sendPromptTo(tab.id, `${about}${text}`, "follow_up"))) {
        throw new Error("The session is not connected, so the message was not sent.");
      }
      setComment("");
      setMerged(false);
      setNote({ text: "Sent to the agent." });
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-rail)] px-4 py-3">
        <button type="button" onClick={onBack} title="Back to the board" className={GHOST}>
          <ArrowLeft className="h-3.5 w-3.5" />
          Board
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-body font-medium text-[var(--text-primary)]">{tab.title}</div>
          <div className="truncate font-mono text-caption text-[var(--text-muted)]">
            {review.branch ?? "detached"} → {target}
          </div>
        </div>
        {confirming ? (
          <>
            <span className="text-body text-[var(--text-secondary)]">
              Delete this copy, its branch, and any work not merged?
            </span>
            <button type="button" onClick={() => setConfirming(false)} className={GHOST}>
              Keep it
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void act(() => removeSessionWorktree(tab.id, true))}
              className={`${GHOST} text-[var(--status-red)]`}
            >
              Delete
            </button>
          </>
        ) : merged ? (
          <button
            type="button"
            disabled={busy || working}
            onClick={() => void act(() => removeSessionWorktree(tab.id, false))}
            className={PRIMARY}
          >
            <Check className="h-3.5 w-3.5" />
            Close session and clean up
          </button>
        ) : (
          <>
            <button type="button" disabled={busy} onClick={() => setConfirming(true)} className={GHOST}>
              <Trash2 className="h-3.5 w-3.5" />
              Discard
            </button>
            <button
              type="button"
              disabled={busy || working || review.files.length === 0}
              title={working ? "Wait for the session to finish" : undefined}
              onClick={() => void merge()}
              className={PRIMARY}
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <GitMerge className="h-3.5 w-3.5" />}
              Merge into {target}
            </button>
          </>
        )}
      </div>
      {note && (
        <div
          role="status"
          className={`shrink-0 border-b border-[var(--border-subtle)] px-4 py-1.5 text-body ${
            note.bad ? "text-[var(--status-red)]" : "text-[var(--status-green)]"
          }`}
        >
          {note.text}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <div className="w-1/4 min-w-32 max-w-64 shrink-0 space-y-1 overflow-y-auto border-r border-[var(--border-subtle)] p-2">
          {review.files.map((f) => (
            <button
              key={f.path}
              type="button"
              title={f.path}
              aria-pressed={selected === f.path}
              onClick={() => setSelected((cur) => (cur === f.path ? null : f.path))}
              className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left font-mono text-caption ${
                shown?.path === f.path
                  ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
              }`}
            >
              <span className="min-w-0 flex-1 truncate">{f.path}</span>
              <span className="text-[var(--diff-add-fg)]">+{f.additions}</span>
              <span className="text-[var(--diff-del-fg)]">−{f.deletions}</span>
            </button>
          ))}
          {review.files.length === 0 && (
            <div className="px-2 py-4 text-body text-[var(--text-muted)]">
              {merged ? "Everything is merged." : "No changes yet."}
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1 overflow-auto p-3">
          {diff === null ? (
            !note && <Loader2 className="h-4 w-4 animate-spin text-[var(--text-muted)]" />
          ) : (
            <DiffView diff={shown?.diff ?? ""} maxHeight="none" />
          )}
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (comment.trim()) void ask();
        }}
        className="flex shrink-0 items-end gap-2 border-t border-[var(--border-subtle)] px-4 py-2.5"
      >
        <textarea
          rows={2}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          placeholder={selected ? `Ask for a change in ${selected}` : "Ask for a change"}
          className="min-w-0 flex-1 resize-none rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-1.5 text-body text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
        />
        <button type="submit" disabled={busy || !comment.trim()} className={GHOST}>
          Send to agent
        </button>
      </form>
    </div>
  );
}
