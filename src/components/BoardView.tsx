import { groupOpenTabs } from "../lib/openProjects";
import React, { useMemo, useState } from "react";
import { AlertTriangle, GitBranch } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { baseName, formatCost } from "../lib/format";
import { STAGES, findOverlaps, sessionStage, type Overlap } from "../lib/orchestration";
import { summarize } from "../lib/subagents";
import type { SessionTab } from "../types/omp";
import { StatusCube, sessionStatus } from "./AgentsPanel";
import { ExtensionUiCard } from "./ExtensionUiCard";
import { ReviewPanel } from "./ReviewPanel";

const BUTTON =
  "rounded-md border border-[var(--border-default)] px-2 py-0.5 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]";

function changeTotals(tab: SessionTab) {
  const files = tab.review?.files ?? [];
  return {
    files: files.length,
    added: files.reduce((sum, f) => sum + f.additions, 0),
    removed: files.reduce((sum, f) => sum + f.deletions, 0),
  };
}

function Changes({ tab }: { tab: SessionTab }) {
  const { files, added, removed } = changeTotals(tab);
  return (
    <span className="font-mono text-caption tabular-nums">
      {files} {files === 1 ? "file" : "files"}{" "}
      <span className="text-[var(--diff-add-fg)]">+{added}</span>{" "}
      <span className="text-[var(--diff-del-fg)]">−{removed}</span>
    </span>
  );
}

const modelName = (tab: SessionTab) => tab.ompState.model?.name ?? tab.ompState.model?.id ?? "—";

function SessionTile({
  tab,
  overlaps,
  onReview,
}: {
  tab: SessionTab;
  overlaps: Overlap[];
  onReview: () => void;
}) {
  const { switchTab, tabs, respondToUiRequest } = useApp();
  const status = sessionStatus(tab);
  const agents = summarize(tab.subagents);
  const request = tab.pendingUiRequests[0];
  const others = [
    ...new Set(
      overlaps.flatMap((o) => o.tabIds.filter((id) => id !== tab.id))
    ),
  ].map((id) => tabs.find((t) => t.id === id)?.title ?? "another session");

  return (
    <article className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
      <button type="button" onClick={() => switchTab(tab.id)} className="block w-full text-left">
        <span className="line-clamp-2 text-body leading-snug font-medium text-[var(--text-primary)]">
          {tab.title}
        </span>
        <span className="mt-1 flex items-center gap-1.5 text-caption text-[var(--text-muted)]">
          <StatusCube color={status.color} pulse={status.pulse} />
          {status.label}
        </span>
      </button>
      <div className="flex min-w-0 items-center gap-1.5 text-caption text-[var(--text-muted)]">
        {tab.review && <GitBranch className="h-3 w-3 shrink-0" />}
        <span className="truncate" title={tab.cwd}>
          {tab.review?.branch ?? baseName(tab.cwd)}
        </span>
        <span className="flex-1" />
        {(tab.sessionStats?.cost ?? 0) > 0 && (
          <span className="font-mono tabular-nums">{formatCost(tab.sessionStats!.cost)}</span>
        )}
      </div>
      {tab.subagents.length > 0 && (
        <div className="text-caption text-[var(--text-secondary)]">
          {agents.running} of {tab.subagents.length} agents working
          {agents.failed > 0 && `, ${agents.failed} failed`}
        </div>
      )}
      {tab.connectionError && (
        <div className="line-clamp-3 text-caption text-[var(--status-red)]">{tab.connectionError}</div>
      )}
      {overlaps.length > 0 && (
        <div
          title={overlaps.map((o) => o.path).join("\n")}
          className="flex items-start gap-1.5 rounded-md bg-[var(--status-amber-bg)] px-2 py-1 text-caption text-[var(--status-amber)]"
        >
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
          <span className="min-w-0 break-words">
            {overlaps.length === 1 ? baseName(overlaps[0].path) : `${overlaps.length} files`} also
            changed in {others.join(", ")}
          </span>
        </div>
      )}
      {request && <ExtensionUiCard key={request.id} request={request} onRespond={respondToUiRequest} />}
      {tab.review && tab.review.files.length > 0 && (
        <div className="flex items-center justify-between">
          <Changes tab={tab} />
          <button type="button" onClick={onReview} className={BUTTON}>
            Review
          </button>
        </div>
      )}
    </article>
  );
}

/** Attempts at one task side by side. */
function CompareTable({ tabs, onReview }: { tabs: SessionTab[]; onReview: (id: string) => void }) {
  return (
    <section className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3">
      <h2 className="mb-2 truncate text-body font-medium text-[var(--text-primary)]">
        Compare: {tabs[0].title}
      </h2>
      <table className="w-full text-left text-body text-[var(--text-secondary)]">
        <thead className="text-caption text-[var(--text-muted)]">
          <tr>
            {["Model", "Status", "Changes", "Cost", ""].map((h) => (
              <th key={h} className="pb-1 font-normal">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {tabs.map((tab) => {
            const status = sessionStatus(tab);
            return (
              <tr key={tab.id} className="border-t border-[var(--border-subtle)]">
                <td className="py-1.5 pr-3 text-[var(--text-primary)]">{modelName(tab)}</td>
                <td className="py-1.5 pr-3">
                  <span className="inline-flex items-center gap-1.5">
                    <StatusCube color={status.color} pulse={status.pulse} />
                    {status.label}
                  </span>
                </td>
                <td className="py-1.5 pr-3">
                  <Changes tab={tab} />
                </td>
                <td className="py-1.5 pr-3 font-mono text-caption tabular-nums">
                  {formatCost(tab.sessionStats?.cost ?? 0)}
                </td>
                <td className="py-1.5 text-right">
                  <button
                    type="button"
                    disabled={!tab.review}
                    onClick={() => onReview(tab.id)}
                    className={`${BUTTON} disabled:opacity-40`}
                  >
                    Review
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

export function BoardView() {
  const { tabs: allTabs } = useApp();
  const [project, setProject] = useState("");
  const projects = useMemo(() => groupOpenTabs(allTabs), [allTabs]);
  const selected = projects.find((p) => p.path === project);
  const tabs = selected?.sessions ?? allTabs;
  const [reviewing, setReviewing] = useState<string | null>(null);
  const overlaps = useMemo(() => findOverlaps(allTabs), [allTabs]);
  const groups = useMemo(() => {
    const byGroup = new Map<string, SessionTab[]>();
    for (const tab of tabs) {
      if (tab.group) byGroup.set(tab.group, [...(byGroup.get(tab.group) ?? []), tab]);
    }
    return [...byGroup.values()].filter((g) => g.length > 1);
  }, [tabs]);

  const reviewed = tabs.find((t) => t.id === reviewing);
  if (reviewed?.review) {
    return <ReviewPanel key={reviewed.id} tab={reviewed} onBack={() => setReviewing(null)} />;
  }

  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-auto p-4">
      <div className="flex items-center gap-3">
        <select aria-label="Filter board by project" value={selected?.path ?? ""}
          onChange={(e) => setProject(e.target.value)}
          className="min-w-0 max-w-[60%] truncate rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-1.5 text-body">
          <option value="">All projects</option>
          {projects.map(({ path }) => (
            <option key={path} value={path}>{path}</option>
          ))}
        </select>
        <span className="shrink-0 whitespace-nowrap text-caption text-[var(--text-secondary)]">{tabs.length} open {tabs.length === 1 ? "session" : "sessions"}</span>
      </div>
      {groups.map((group) => (
        <CompareTable key={group[0].group} tabs={group} onReview={setReviewing} />
      ))}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,218px),1fr))] gap-3">
        {STAGES.map((stage) => {
          const items = tabs.filter((t) => sessionStage(t) === stage.id);
          return (
            <section key={stage.id} aria-label={stage.label} className="min-w-0 space-y-2 rounded-2xl bg-[var(--bg-rail)] p-2.5">
              <h2 className="flex items-center gap-2 px-1 text-body font-medium text-[var(--text-secondary)]">
                {stage.label}
                <span className="text-caption text-[var(--text-muted)] tabular-nums">
                  {items.length}
                </span>
              </h2>
              {items.length === 0 && (
                <p className="px-1 py-4 text-center text-caption text-[var(--text-muted)]">No sessions</p>
              )}
              {items.map((tab) => (
                <SessionTile
                  key={tab.id}
                  tab={tab}
                  overlaps={overlaps.filter((o) => o.tabIds.includes(tab.id))}
                  onReview={() => setReviewing(tab.id)}
                />
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
