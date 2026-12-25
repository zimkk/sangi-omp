import React from "react";
import { ArrowUpCircle, ExternalLink, Loader2, RefreshCw, X } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { useUpdates, type UpdateTarget } from "../store/useUpdates";
import { formatRelativeTime } from "../lib/format";
import { openExternalUrl } from "../lib/tauri";
import { OMP_RELEASES_PAGE, RELEASES_PAGE } from "../lib/updates";

const NAMES: Record<UpdateTarget, string> = { app: "Sangi-omp", omp: "omp CLI" };
const PAGES: Record<UpdateTarget, string> = { app: RELEASES_PAGE, omp: OMP_RELEASES_PAGE };

const PRIMARY =
  "inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-60";

function UpdateButton({ target }: { target: UpdateTarget }) {
  const updates = useUpdates();
  const { phase, available } = updates[target];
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
      disabled={updating || updates.app.phase === "updating" || updates.omp.phase === "updating"}
      onClick={() => void updates.update(target)}
      className={PRIMARY}
    >
      {updating && <Loader2 className="h-3 w-3 animate-spin" />}
      {updating ? "Updating…" : "Update"}
    </button>
  );
}

/** The "update available" card at the foot of the sidebar. */
export function UpdateNotice() {
  const updates = useUpdates();
  if (updates.notices.length === 0) return null;
  return (
    <div role="status" className="mx-2 mb-2 space-y-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] p-2.5">
      <div className="flex items-center gap-1.5 text-[11.5px] font-medium" style={{ color: "var(--brand)" }}>
        <ArrowUpCircle className="h-3.5 w-3.5" strokeWidth={1.8} />
        Update available
      </div>
      {updates.notices.map((target) => {
        const { available, current, phase, message, error } = updates[target];
        return (
          <div key={target}>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1 leading-tight">
                <div className="truncate text-[12px] font-medium text-[var(--text-primary)]">
                  {NAMES[target]}
                </div>
                <div className="truncate font-mono text-[10.5px] text-[var(--text-muted)]">
                  {phase === "restart" ? "Ready to restart" : `${current ?? "?"} → ${available}`}
                </div>
              </div>
              <UpdateButton target={target} />
              {phase === "idle" && (
                <button
                  type="button"
                  aria-label={`Hide the ${NAMES[target]} update`}
                  title="Hide until the next version"
                  onClick={() => updates.dismiss(target)}
                  className="shrink-0 rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            {(error || (phase === "updating" && message)) && (
              <div
                title={error ?? message ?? undefined}
                className={`mt-1 line-clamp-3 text-[10.5px] break-words ${
                  error ? "text-[var(--status-red)]" : "text-[var(--text-muted)]"
                }`}
              >
                {error ?? message}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Title bar button that stands in for the card while the sidebar is closed. */
export function UpdatePill() {
  const { notices } = useUpdates();
  const { sidebarOpen, openSettings } = useApp();
  if (sidebarOpen || notices.length === 0) return null;
  return (
    <button
      type="button"
      onClick={() => openSettings("updates")}
      className="mr-1 inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-medium whitespace-nowrap"
      style={{ backgroundColor: "var(--brand-soft)", color: "var(--brand)" }}
    >
      <ArrowUpCircle className="h-3 w-3" strokeWidth={2} />
      Update available
    </button>
  );
}

export function UpdatesPanel() {
  const updates = useUpdates();
  const checking = updates.app.phase === "checking" || updates.omp.phase === "checking";
  const updating = updates.app.phase === "updating" || updates.omp.phase === "updating";

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
      {(["app", "omp"] as const).map((target) => {
        const { current, available, checked, phase, message, error } = updates[target];
        const status =
          phase === "checking"
            ? "Checking…"
            : phase === "updating" || phase === "restart"
              ? message
              : available
                ? `Version ${available} is available`
                : (message ?? (checked ? "Up to date" : "Not checked yet"));
        return (
          <div
            key={target}
            className="flex items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-4 py-3"
          >
            <div className="min-w-0">
              <div className="flex items-baseline gap-2 text-[13px] font-medium text-[var(--text-primary)]">
                {NAMES[target]}
                <span className="font-mono text-[11px] font-normal text-[var(--text-muted)]">
                  {current ?? "not installed"}
                </span>
              </div>
              <div
                className={`mt-0.5 text-[11.5px] break-words ${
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
                onClick={() => void openExternalUrl(PAGES[target]).catch(() => {})}
                className="inline-flex items-center gap-1 text-[11.5px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Releases
                <ExternalLink className="h-3 w-3" strokeWidth={1.7} />
              </button>
              <UpdateButton target={target} />
            </div>
          </div>
        );
      })}
      <div className="flex items-center justify-between gap-4 px-4 py-2.5">
        <span className="text-[11.5px] text-[var(--text-muted)]">
          {updates.lastChecked
            ? `Last checked ${formatRelativeTime(updates.lastChecked)}`
            : "Not checked since the app started"}
        </span>
        <button
          type="button"
          disabled={checking || updating}
          onClick={() => void updates.checkNow()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${checking ? "animate-spin" : ""}`} />
          Check now
        </button>
      </div>
    </div>
  );
}
