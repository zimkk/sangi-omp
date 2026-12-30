import React from "react";
import { ArrowUpCircle, ExternalLink, RefreshCw, X } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { useUpdates } from "../store/useUpdates";
import { formatRelativeTime } from "../lib/format";
import { openExternalUrl } from "../lib/tauri";
import { RELEASES_PAGE, updateSummary } from "../lib/updates";
import { WorkingMark } from "./Activity";

const PRIMARY =
  "inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-2.5 py-1 text-caption font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-60";

/** The app and the engine it runs on, as the one thing the user knows: Sangi. */
function useSummary() {
  const { app, omp } = useUpdates();
  return updateSummary(app, omp);
}

function UpdateButton() {
  const updates = useUpdates();
  const { phase, available } = useSummary();
  if (phase === "restart") {
    return (
      <button type="button" onClick={() => void updates.restart()} className={PRIMARY}>
        Restart
      </button>
    );
  }
  if (!available) return null;
  const updating = phase === "updating";
  return (
    <button
      type="button"
      disabled={updating}
      onClick={() => void updates.updateAll()}
      className={PRIMARY}
    >
      {updating && <WorkingMark className="sangi-cells-plain h-2.5 w-2.5" />}
      {updating ? "Updating…" : "Update"}
    </button>
  );
}

/** The "Sangi needs an update" card at the foot of the sidebar. */
export function UpdateNotice() {
  const updates = useUpdates();
  const { phase, message, error, detail } = useSummary();
  if (updates.notices.length === 0) return null;
  return (
    <div
      role="status"
      className="sangi-rise mx-2 mb-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] p-2.5"
    >
      <div className="flex items-center gap-2">
        <ArrowUpCircle className="h-4 w-4 shrink-0 text-[var(--brand)]" strokeWidth={1.8} />
        <div className="min-w-0 flex-1 text-body leading-tight font-medium text-[var(--text-primary)]">
          {phase === "restart"
            ? "Sangi is ready to restart"
            : phase === "updating"
              ? "Updating Sangi"
              : "Sangi needs an update"}
        </div>
        {phase === "idle" && (
          <button
            type="button"
            aria-label="Hide this update"
            title="Hide until the next version"
            onClick={() => updates.notices.forEach(updates.dismiss)}
            className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
      <div className="mt-1.5 flex items-end justify-between gap-2">
        <div
          title={error ?? message ?? detail}
          className={`line-clamp-3 min-w-0 text-micro break-words ${
            error ? "text-[var(--status-red)]" : "text-[var(--text-muted)]"
          }`}
        >
          {error ?? (phase === "updating" ? message : null) ?? detail}
        </div>
        <UpdateButton />
      </div>
    </div>
  );
}

/** Title bar button that stands in for the card while the sidebar is closed. */
export function UpdatePill() {
  const { notices } = useUpdates();
  const { phase } = useSummary();
  const { sidebarOpen, openSettings } = useApp();
  if (sidebarOpen || notices.length === 0) return null;
  const says =
    phase === "updating" ? "Updating Sangi" : phase === "restart" ? "Restart to update" : "Sangi needs an update";
  return (
    <button
      type="button"
      onClick={() => openSettings("updates")}
      title={says}
      aria-label={says}
      className="mr-1 inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-caption font-medium whitespace-nowrap"
      style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand)" }}
    >
      {phase === "updating" ? (
        <WorkingMark className="h-2.5 w-2.5" />
      ) : (
        <ArrowUpCircle className="h-3 w-3" strokeWidth={2} />
      )}
      <span className="hidden lg:inline">{says}</span>
    </button>
  );
}

export function UpdatesPanel() {
  const updates = useUpdates();
  const { phase, available, message, error, detail } = useSummary();
  const status =
    phase === "checking"
      ? "Checking…"
      : phase === "updating" || phase === "restart"
        ? message
        : available
          ? `Sangi needs an update. ${detail}`
          : (message ?? (updates.app.checked || updates.omp.checked ? "Up to date" : "Not checked yet"));

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
      <div className="flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2 text-body font-medium text-[var(--text-primary)]">
            Sangi
            <span className="font-mono text-caption font-normal text-[var(--text-muted)]">
              {updates.app.current}
              {updates.omp.current && ` · engine ${updates.omp.current}`}
            </span>
          </div>
          <div
            className={`mt-0.5 text-caption break-words ${
              error
                ? "text-[var(--status-red)]"
                : available
                  ? "text-[var(--brand)]"
                  : "text-[var(--text-muted)]"
            }`}
          >
            {error ?? status}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void openExternalUrl(RELEASES_PAGE).catch(() => {})}
            className="inline-flex items-center gap-1 text-caption text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            What's new
            <ExternalLink className="h-3 w-3" strokeWidth={1.7} />
          </button>
          <UpdateButton />
        </div>
      </div>
      <p className="px-4 pt-2 text-caption text-[var(--text-muted)]">
        Agents and terminals keep running during desktop restarts. Reopen Sangi to answer approvals.
      </p>
      <div className="flex items-center justify-between gap-4 px-4 py-2.5">
        <span className="text-caption text-[var(--text-muted)]">
          {updates.lastChecked
            ? `Last checked ${formatRelativeTime(updates.lastChecked)}`
            : "Not checked since the app started"}
        </span>
        <button
          type="button"
          disabled={phase === "checking" || phase === "updating"}
          onClick={() => void updates.checkNow()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] px-3 py-1.5 text-body font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${phase === "checking" ? "animate-spin" : ""}`} />
          Check now
        </button>
      </div>
    </div>
  );
}
