import React, { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, ChevronLeft, ChevronRight, GitMerge, Loader2, Trash2, X } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { baseName } from "../lib/format";
import { useKept } from "../lib/kept";
import { hasStopped, isBusy, splitDiff, unsavedFiles } from "../lib/orchestration";
import { shortcut } from "../lib/platform";
import { getWorktreeDiff } from "../lib/tauri";
import type { SessionTab } from "../types/omp";
import { useEscape } from "../lib/useEscape";
import { modelBadge } from "./AgentsPanel";
import { DiffView } from "./DiffView";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const GHOST =
  "inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-body text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40";
const PRIMARY =
  "inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-3 py-1 text-body font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-40";

const attemptName = (t: SessionTab) =>
  modelBadge(t.ompState.model ? `${t.ompState.model.provider}/${t.ompState.model.id}` : "").name || t.title;

/** The work of a worktree session: read it, ask for changes, then merge or discard it. */
export function ReviewPanel({ tab, onBack }: { tab: SessionTab; onBack: () => void }) {
  const { tabs, mergeSession, removeSessionWorktree, sendPromptTo, switchTab, reconnectOmp } = useApp();
  const key = `review ${tab.mcpId ?? tab.id}`;
  const [diff, setDiff] = useState<string | null>(null);
  const [selected, setSelected] = useKept<string | null>(`${key} file`, null);
  /** Whether what is asked for is about the shown file rather than all of the work. */
  const [aboutFile, setAboutFile] = useKept(`${key} about`, false);
  const [comment, setComment] = useKept(`${key} comment`, "");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<"this" | "others" | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);

  const review = tab.review!;
  const target = review.mainBranch ?? "the main checkout";
  const { merged } = tab;
  const working = isBusy(tab) || tab.connectionStatus === "connecting";
  const others = tab.group ? tabs.filter((t) => t.group === tab.group && t.id !== tab.id && t.review) : [];
  useEscape(true, () => (confirming ? setConfirming(null) : onBack()));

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
  const { files } = review;
  const at = Math.max(0, files.findIndex((f) => f.path === selected));
  const file = files[at]?.path;
  const shown = parts.find((p) => p.path === file);
  const about = aboutFile && file;
  const offline = hasStopped(tab) || tab.connectionStatus === "disconnected";
  /** A line above the message box. */
  const strip = Boolean(about) || offline;

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setNote(null);
    try {
      await work();
    } catch (err) {
      setNote({ text: unsavedFiles(errorText(err)) ?? errorText(err), bad: true });
    } finally {
      setBusy(false);
    }
  };

  const merge = () =>
    act(async () => {
      const result = await mergeSession(tab.id);
      if (result.merged) {
        setNote({ text: `Merged into ${target}.` });
      } else {
        setNote({
          text: `Not merged: ${result.conflicts.join(", ")} also changed in ${target}. Nothing was touched there. You can ask the agent to resolve it.`,
          bad: true,
        });
        setAboutFile(false);
        // What the user is writing comes first
        setComment((cur) =>
          cur.trim() ? cur : `Merge ${target} into this branch and resolve the conflicts in ${result.conflicts.join(", ")}, keeping both sides' intent.`
        );
      }
    });

  const ask = () =>
    act(async () => {
      const text = comment.trim();
      if (!(await sendPromptTo(tab.id, `${about ? `About \`${about}\`: ` : ""}${text}`, "follow_up"))) {
        throw new Error("The session is not connected, so the message was not sent.");
      }
      setComment("");
      setAboutFile(false);
      setNote({ text: "Sent to the agent." });
    });

  /** One after the other, as git locks the repository. */
  const discardOthers = () =>
    act(async () => {
      for (const other of others) {
        try {
          await removeSessionWorktree(other.id, true);
        } catch (err) {
          throw new Error(`The attempt of ${attemptName(other)} is still there: ${errorText(err)}`);
        }
      }
      setConfirming(null);
      setNote({ text: "The other attempts are gone." });
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-rail)] px-4 py-3">
        <button type="button" onClick={onBack} title="Back to the board" className={GHOST}>
          <ArrowLeft className="h-3.5 w-3.5" />
          Board
        </button>
        <div className="min-w-0 flex-[1_1_11rem]">
          <div className="truncate text-body font-medium text-[var(--text-primary)]">{tab.title}</div>
          <div className="truncate font-mono text-caption text-[var(--text-muted)]">
            {review.branch ?? "detached"} → {target}
          </div>
        </div>
        {confirming ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-body text-[var(--text-secondary)]">
              {confirming === "this"
                ? "Delete this copy, its branch, and any work not merged?"
                : `Delete the ${others.length === 1 ? "copy" : "copies"} of ${new Intl.ListFormat("en").format(others.map(attemptName))}, with ${others.length === 1 ? "its" : "their"} work?`}
            </span>
            <button type="button" onClick={() => setConfirming(null)} className={GHOST}>
              Keep it
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void (confirming === "others"
                  ? discardOthers()
                  : act(() => removeSessionWorktree(tab.id, true)))
              }
              className={`${GHOST} !text-[var(--status-red)]`}
            >
              Delete
            </button>
          </div>
        ) : merged ? (
          <>
            {others.length > 0 && (
              <button type="button" disabled={busy} onClick={() => setConfirming("others")} className={GHOST}>
                <Trash2 className="h-3.5 w-3.5" />
                {others.length === 1 ? "Discard the other attempt" : `Discard the other ${others.length} attempts`}
              </button>
            )}
            <button
              type="button"
              disabled={busy || working}
              onClick={() => void act(() => removeSessionWorktree(tab.id, false))}
              className={PRIMARY}
            >
              <Check className="h-3.5 w-3.5" />
              Close and clean up
            </button>
          </>
        ) : (
          <>
            {working && (
              <span className="text-caption text-[var(--text-muted)]">
                {tab.connectionStatus === "connecting" ? "Connecting…" : "Still working. Merge when it is done."}
              </span>
            )}
            <button type="button" onClick={() => switchTab(tab.id)} className={GHOST}>
              Open chat
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirming("this")} className={GHOST}>
              <Trash2 className="h-3.5 w-3.5" />
              Discard
            </button>
            <button
              type="button"
              disabled={busy || working || files.length === 0}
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
          {files.map((f) => (
            <button
              key={f.path}
              type="button"
              title={f.path}
              aria-current={file === f.path}
              onClick={() => {
                setSelected(f.path);
                setAboutFile(true);
              }}
              className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left font-mono text-caption ${
                file === f.path
                  ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
              }`}
            >
              <span className="min-w-0 flex-1 truncate">{f.path}</span>
              <span className="text-[var(--diff-add-fg)]">+{f.additions}</span>
              <span className="text-[var(--diff-del-fg)]">−{f.deletions}</span>
            </button>
          ))}
          {files.length === 0 && (
            <div className="px-2 py-4 text-body text-[var(--text-muted)]">
              {merged ? "Everything is merged." : "No changes yet."}
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1 overflow-auto p-3">
          {files.length > 1 && (
            <div className="mb-2 flex items-center gap-1 text-caption text-[var(--text-muted)]">
              <span className="min-w-0 flex-1 truncate font-mono" title={file}>{file}</span>
              <span className="shrink-0 tabular-nums">{at + 1} of {files.length}</span>
              {([[-1, "Previous file", ChevronLeft], [1, "Next file", ChevronRight]] as const).map(([step, label, Icon]) => (
                <button
                  key={label}
                  type="button"
                  title={label}
                  aria-label={label}
                  disabled={!files[at + step]}
                  onClick={() => setSelected(files[at + step].path)}
                  className="shrink-0 rounded-md p-1 hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-35"
                >
                  <Icon className="h-3.5 w-3.5" strokeWidth={1.65} />
                </button>
              ))}
            </div>
          )}
          {diff === null ? (
            !note && <Loader2 className="h-4 w-4 animate-spin text-[var(--text-muted)]" />
          ) : file && !shown ? (
            <p className="py-4 text-body text-[var(--text-muted)]">This file has no text to compare.</p>
          ) : (
            <DiffView diff={shown?.diff ?? ""} maxHeight="none" />
          )}
        </div>
      </div>

      {strip && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] px-4 pt-2 text-caption text-[var(--text-secondary)]">
          {about && (
            <span title={about} className="inline-flex min-w-0 items-center gap-1 rounded-md bg-[var(--bg-surface-active)] py-0.5 pr-1 pl-2">
              <span className="truncate">About {baseName(about)}</span>
              <button
                type="button"
                aria-label="Ask about all of the work instead"
                title="Ask about all of the work instead"
                onClick={() => setAboutFile(false)}
                className="shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
          {offline && (
            <>
              <span>The session is not connected.</span>
              <button type="button" disabled={busy} onClick={() => void act(() => reconnectOmp({ tabId: tab.id }))} className={GHOST}>
                Reconnect
              </button>
            </>
          )}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (comment.trim() && !busy) void ask();
        }}
        className={`flex shrink-0 items-end gap-2 border-[var(--border-subtle)] px-4 py-2.5 ${strip ? "" : "border-t"}`}
      >
        <textarea
          rows={2}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          aria-label="Ask for a change"
          placeholder={`Ask for a change (${shortcut("⌘")}Enter to send)`}
          className="min-w-0 flex-1 resize-none rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-1.5 text-body text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
        />
        <button type="submit" disabled={busy || !comment.trim()} className={GHOST}>
          Send to agent
        </button>
      </form>
    </div>
  );
}
