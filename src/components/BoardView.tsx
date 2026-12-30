import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Square } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { clock, sessionActivity } from "../lib/activity";
import { baseName, formatCost } from "../lib/format";
import { useKept } from "../lib/kept";
import { groupOpenTabs, projectOf, shortNames } from "../lib/openProjects";
import { STAGES, findOverlaps, hasStopped, isBusy, sessionStage, type Overlap } from "../lib/orchestration";
import { projectKey } from "../lib/projects";
import { summarize } from "../lib/subagents";
import type { SessionTab } from "../types/omp";
import { StatusCube, sessionStatus, useNow } from "./AgentsPanel";
import { ExtensionUiCard } from "./ExtensionUiCard";
import { ReviewPanel } from "./ReviewPanel";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The project the board is narrowed to; "" for all. */
export const BOARD_PROJECT = "board project";
/** The sessions of a task that was just started, which the board then shows. */
export const BOARD_FRESH = "board fresh";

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
  if (files === 0) return <span className="text-caption text-[var(--text-muted)]">No changes</span>;
  return (
    <span className="font-mono text-caption tabular-nums">
      {files} {files === 1 ? "file" : "files"}{" "}
      <span className="text-[var(--diff-add-fg)]">+{added}</span>{" "}
      <span className="text-[var(--diff-del-fg)]">−{removed}</span>
    </span>
  );
}

const modelName = (tab: SessionTab) => tab.ompState.model?.name ?? tab.ompState.model?.id ?? "—";

/** What a session is doing and for how long, or how its last run ended. */
function TileStatus({ tab }: { tab: SessionTab }) {
  const status = sessionStatus(tab);
  const activity = sessionActivity(tab);
  const now = useNow(Boolean(activity && tab.workingSince));
  const time = activity
    ? tab.workingSince && clock(now - tab.workingSince)
    : tab.workedFor && sessionStage(tab) === "review" && `worked ${clock(tab.workedFor)}`;
  return (
    <span className="mt-1 flex min-w-0 items-center gap-1.5 text-caption text-[var(--text-muted)]">
      <StatusCube id={tab.id} color={status.color} pulse={status.pulse} />
      <span className="truncate tabular-nums">
        {activity ?? status.label}
        {time && ` · ${time}`}
      </span>
    </span>
  );
}

function SessionTile({
  tab,
  project,
  overlaps,
  fresh,
}: {
  tab: SessionTab;
  /** Its name, where sessions of several projects are shown. */
  project?: string;
  overlaps: Overlap[];
  fresh: boolean;
}) {
  const {
    switchTab, tabs, respondToUiRequest, openBoard, openFlow, stopEverything, reconnectOmp, removeSessionWorktree,
  } = useApp();
  const agents = summarize(tab.subagents);
  const [request] = tab.pendingUiRequests;
  const waiting = tab.pendingUiRequests.length;
  const [error, setError] = useState<string | null>(null);
  const [acting, setActing] = useState(false);
  const root = useRef<HTMLElement>(null);
  const others = [
    ...new Set(
      overlaps.flatMap((o) => o.tabIds.filter((id) => id !== tab.id))
    ),
  ].map((id) => tabs.find((t) => t.id === id)?.title ?? "another session");
  const facts = [
    project,
    // Attempts at one task share their title
    tab.group && modelName(tab),
  ].filter(Boolean).join(" · ");

  useLayoutEffect(() => {
    if (fresh) root.current?.scrollIntoView({ block: "nearest" });
  }, [fresh]);

  const act = async (work: () => Promise<unknown>) => {
    setActing(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setActing(false);
    }
  };

  return (
    <article
      ref={root}
      className={`space-y-2 rounded-xl border bg-[var(--bg-surface)] p-3 transition-colors ${
        fresh ? "sangi-rise border-[var(--brand)]" : "border-[var(--border-subtle)] hover:border-[var(--border-default)]"
      }`}
    >
      <div className="flex items-start gap-1">
        <button
          type="button"
          title={`Open this chat\n${tab.cwd}${tab.review?.branch ? `\n${tab.review.branch}` : ""}`}
          onClick={() => switchTab(tab.id)}
          className="block min-w-0 flex-1 text-left"
        >
          <span className="line-clamp-2 text-body leading-snug font-medium break-words text-[var(--text-primary)]">
            {tab.title}
          </span>
          <TileStatus tab={tab} />
        </button>
        {isBusy(tab) && (
          <button
            type="button"
            aria-label={`Stop ${tab.title}`}
            title="Stop the lead and all its agents"
            onClick={() => void act(() => stopEverything(tab.id))}
            className="-mt-0.5 -mr-1 shrink-0 rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--status-red)]"
          >
            <Square className="h-3 w-3" />
          </button>
        )}
      </div>
      {(facts || (tab.sessionStats?.cost ?? 0) > 0) && (
        <div className="flex min-w-0 items-center gap-1.5 text-caption text-[var(--text-muted)]">
          <span className="truncate" title={facts}>{facts}</span>
          <span className="flex-1" />
          {(tab.sessionStats?.cost ?? 0) > 0 && (
            <span className="font-mono tabular-nums">{formatCost(tab.sessionStats!.cost)}</span>
          )}
        </div>
      )}
      {(tab.subagents.length > 0 || tab.flow) && (
        <button
          type="button"
          title="Open its flow"
          onClick={() => openFlow(tab.id)}
          className="group/flow -mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <span className="min-w-0 flex-1 truncate">
            {tab.subagents.length === 0
              ? "See its flow"
              : `${
                  agents.running > 0
                    ? `${agents.running} of ${tab.subagents.length} agents working`
                    : `${tab.subagents.length} ${tab.subagents.length === 1 ? "agent" : "agents"}`
                }${agents.failed > 0 ? `, ${agents.failed} failed` : ""}`}
          </span>
          <ArrowRight className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />
        </button>
      )}
      {tab.connectionError && (
        <div className="line-clamp-3 text-caption break-words text-[var(--status-red)]">{tab.connectionError}</div>
      )}
      {hasStopped(tab) && (
        <button type="button" disabled={acting} onClick={() => void act(() => reconnectOmp({ tabId: tab.id }))} className={BUTTON}>
          Reconnect
        </button>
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
      {waiting > 1 && (
        <div className="text-caption text-[var(--status-amber)]">1 of {waiting} questions</div>
      )}
      {request && (
        <div className="*:my-0">
          <ExtensionUiCard key={request.id} request={request} onRespond={respondToUiRequest} />
        </div>
      )}
      {tab.review && (
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          {tab.merged ? (
            <button
              type="button"
              disabled={acting || isBusy(tab)}
              title="Closes this session and deletes its copy, which is merged"
              onClick={() => void act(() => removeSessionWorktree(tab.id, false))}
              className={`${BUTTON} disabled:opacity-40`}
            >
              Close and clean up
            </button>
          ) : (
            <Changes tab={tab} />
          )}
          <button type="button" onClick={() => openBoard(tab.id)} className={BUTTON}>
            Review
          </button>
        </div>
      )}
      {error && <div role="alert" className="text-caption break-words text-[var(--status-red)]">{error}</div>}
    </article>
  );
}

/** Attempts at one task side by side. */
function CompareTable({ tabs }: { tabs: SessionTab[] }) {
  const { openBoard, switchTab } = useApp();
  return (
    <section className="overflow-x-auto rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3">
      <h2 className="mb-2 truncate text-body font-medium text-[var(--text-primary)]">
        Compare: {tabs[0].title}
      </h2>
      <table className="w-full min-w-[420px] text-left text-body text-[var(--text-secondary)]">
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
                <td className="py-1.5 pr-3 text-[var(--text-primary)]">
                  <button type="button" title="Open this chat" onClick={() => switchTab(tab.id)} className="text-left hover:underline">
                    {modelName(tab)}
                  </button>
                </td>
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
                    onClick={() => openBoard(tab.id)}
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

/** Idle sessions wait for nothing, so only some of many are shown. */
const FEW = 6;

export function BoardView() {
  const { tabs: allTabs, reviewing, openBoard } = useApp();
  const [project, setProject] = useKept(BOARD_PROJECT, "");
  const [fresh] = useKept<string[]>(BOARD_FRESH, []);
  const [allIdle, setAllIdle] = useKept("board all idle", false);
  const [scroll, setScroll] = useKept("board scroll", 0);
  const list = useRef<HTMLDivElement>(null);
  const projects = useMemo(() => groupOpenTabs(allTabs), [allTabs]);
  const names = useMemo(() => shortNames(projects.map((p) => p.path)), [projects]);
  const selected = projects.find((p) => projectKey(p.path) === project);
  const tabs = selected?.sessions ?? allTabs;
  const overlaps = useMemo(() => findOverlaps(allTabs), [allTabs]);
  const groups = useMemo(() => {
    const byGroup = new Map<string, SessionTab[]>();
    for (const tab of tabs) {
      if (tab.group) byGroup.set(tab.group, [...(byGroup.get(tab.group) ?? []), tab]);
    }
    return [...byGroup.values()].filter((g) => g.length > 1);
  }, [tabs]);

  // Of all, as the way here can be from a chat that the filter leaves out
  const reviewed = allTabs.find((t) => t.id === reviewing && t.review);
  useLayoutEffect(() => {
    // Not past a task that was just started, which brings itself into view
    if (list.current && fresh.length === 0) list.current.scrollTop = scroll;
    // Where it was when the board comes back
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Boolean(reviewed)]);

  if (reviewed) {
    return <ReviewPanel key={reviewed.mcpId ?? reviewed.id} tab={reviewed} onBack={() => openBoard()} />;
  }

  return (
    <div
      ref={list}
      onScroll={(e) => setScroll(e.currentTarget.scrollTop)}
      className="min-h-0 flex-1 space-y-3 overflow-auto p-4"
    >
      {projects.length > 1 && (
        <div className="flex items-center gap-3">
          <select aria-label="Filter board by project" value={selected ? project : ""} title={selected?.path}
            onChange={(e) => setProject(e.target.value)}
            className="min-w-0 max-w-[60%] truncate rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-1.5 text-body">
            <option value="">All projects ({allTabs.length})</option>
            {projects.map(({ path, sessions }) => (
              <option key={path} value={projectKey(path)} title={path}>{names.get(path)} ({sessions.length})</option>
            ))}
          </select>
        </div>
      )}
      {groups.map((group) => (
        <CompareTable key={group[0].group} tabs={group} />
      ))}
      <div className="grid grid-cols-1 items-start gap-3 @min-[560px]:grid-cols-2 @min-[560px]:items-stretch @min-[920px]:grid-cols-4">
        {STAGES.map((stage) => {
          const all = tabs.filter((t) => sessionStage(t) === stage.id);
          const some = stage.id === "idle" && !allIdle && all.length > FEW + 1;
          const items = some ? all.slice(0, FEW) : all;
          return (
            <section
              key={stage.id}
              aria-label={stage.label}
              className={`min-w-0 space-y-2 rounded-2xl bg-[var(--bg-rail)] p-2.5 ${all.length ? "" : "@max-[559px]:py-1.5"}`}
            >
              <h2 className="flex items-center gap-2 px-1 text-body font-medium text-[var(--text-secondary)]">
                {stage.label}
                <span
                  className={`text-caption tabular-nums ${
                    stage.id === "needs_you" && all.length ? "text-[var(--status-amber)]" : "text-[var(--text-muted)]"
                  }`}
                >
                  {all.length}
                </span>
              </h2>
              {all.length === 0 && (
                <p className="px-1 py-4 text-center text-caption text-[var(--text-muted)] @max-[559px]:hidden">No sessions</p>
              )}
              {items.map((tab) => (
                <SessionTile
                  key={tab.id}
                  tab={tab}
                  project={!selected && projects.length > 1 ? names.get(projectOf(tab)) ?? baseName(projectOf(tab)) : undefined}
                  overlaps={overlaps.filter((o) => o.tabIds.includes(tab.id))}
                  fresh={fresh.includes(tab.id)}
                />
              ))}
              {some && (
                <button type="button" onClick={() => setAllIdle(true)} className="w-full rounded-lg py-1.5 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]">
                  Show all {all.length}
                </button>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
