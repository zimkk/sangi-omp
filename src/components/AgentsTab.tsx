import React, { useState } from "react";
import { ChevronRight } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { LEAD_ID, flowGraph, whyWaiting, type FlowNode } from "../lib/flow";
import { formatCost, formatTokens } from "../lib/format";
import { useKept } from "../lib/kept";
import { isBusy } from "../lib/orchestration";
import { isRunning, summarize } from "../lib/subagents";
import type { SessionTab } from "../types/omp";
import { AgentRow, StatusCube, agentColor, sessionStatus, useNow } from "./AgentsPanel";
import { TeamEditor } from "./TeamEditor";

/** The session on screen, whichever view shows it; null where several are, or none. */
export function useWatched(): SessionTab | null {
  const { tabs, activeTab, mainView, reviewing, flowTab } = useApp();
  if (mainView === "chat") return activeTab;
  const id = mainView === "board" ? reviewing : mainView === "flow" ? flowTab : null;
  return tabs.find((t) => t.id === id) ?? null;
}

const isPart = (node: FlowNode) => node.agent?.id.includes(".") ?? false;
const idOf = (node: FlowNode) => node.agent?.id ?? node.id;

/** Each agent or step of a run, apart by what it does now. */
function Run({ tab, heading }: { tab: SessionTab; heading: boolean }) {
  const { switchTab } = useApp();
  const now = useNow(tab.subagents.some(isRunning));
  const { nodes } = flowGraph(tab.title, tab.flow ?? null, tab.subagents);
  const all = nodes.filter((n) => n.id !== LEAD_ID);
  const status = sessionStatus(tab);
  const totals = summarize(tab.subagents);
  const busy = isBusy(tab) || tab.connectionStatus === "connecting";
  /** What an agent started itself stays below it. */
  const parts = (node: FlowNode) =>
    all.filter((n) => isPart(n) && node.agent && idOf(n).startsWith(`${node.agent.id}.`) && !idOf(n).slice(node.agent.id.length + 1).includes("."));
  const roots = all.filter((n) => !isPart(n) || !all.some((p) => p.agent && idOf(n).startsWith(`${p.agent.id}.`)));
  const working = (n: FlowNode): boolean => n.status === "running" || parts(n).some(working);
  const latest = (a: FlowNode, b: FlowNode) => (b.agent?.startedAt ?? 0) - (a.agent?.startedAt ?? 0);
  const groups = [
    { label: "Working", items: roots.filter(working) },
    { label: "Up next", items: roots.filter((n) => !n.agent && busy) },
    { label: "Finished", items: roots.filter((n) => n.agent && !working(n)).sort(latest) },
    { label: "Did not run", items: roots.filter((n) => !n.agent && !busy) },
  ].filter((g) => g.items.length > 0);

  const row = (node: FlowNode): React.ReactNode => (
    <React.Fragment key={node.id}>
      {node.agent ? (
        <AgentRow tabId={tab.id} agent={node.agent} now={now} title={node.step?.name} />
      ) : (
        <div className="flex items-center gap-2.5 py-1.5 pr-2 pl-2 text-[var(--text-muted)]">
          <span className="flex opacity-45"><StatusCube color="--text-muted" /></span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body leading-5">{node.title}</span>
            <span className="block truncate text-caption">{tab.flow && whyWaiting(tab.flow, nodes, node.id, busy)}</span>
          </span>
        </div>
      )}
      {parts(node).length > 0 && (
        <div className="ml-4 border-l border-[var(--border-subtle)] pl-1.5">{parts(node).map(row)}</div>
      )}
    </React.Fragment>
  );

  return (
    <section aria-label={tab.title}>
      {heading && (
        <button
          type="button"
          title={`Go to its chat\n${tab.cwd}`}
          onClick={() => switchTab(tab.id)}
          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-[var(--bg-surface-hover)]"
        >
          <StatusCube color={status.color} pulse={status.pulse} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body leading-5 font-medium">{tab.title}</span>
            <span className="block truncate text-caption text-[var(--text-muted)]">{status.label}</span>
          </span>
        </button>
      )}
      {all.length > 0 && (
        <div className="flex items-center gap-2 px-2 pt-2 pb-1 text-caption text-[var(--text-muted)]">
          {/* One piece for each, which fills as the work gets done */}
          <span aria-hidden="true" className="flex h-1 min-w-0 flex-1 gap-0.5">
            {all.slice(0, 40).map((n) => (
              <span
                key={n.id}
                className={`h-full min-w-0 flex-1 rounded-full transition-colors duration-500 ${n.status === "running" ? "agent-cube-waiting" : ""}`}
                style={{ background: `var(${n.agent ? agentColor(n.agent) : "--border-default"})` }}
              />
            ))}
          </span>
          <span className="shrink-0 tabular-nums">
            {all.filter((n) => n.status === "completed").length} of {all.length} done
          </span>
        </div>
      )}
      {/* One list, so that a row that changes its group stays the same one and settles in view */}
      <div>
        {groups.flatMap(({ label, items }) => [
          <h4 key={`group ${label}`} className="px-2 pt-3 pb-0.5 text-caption text-[var(--text-muted)]">{label}</h4>,
          ...items.map(row),
        ])}
      </div>
      {tab.subagents.length > 0 && (
        <p className="px-2 pt-3 text-caption text-[var(--text-muted)] tabular-nums">
          {formatTokens(totals.tokens)} tokens{totals.cost > 0 && ` · ${formatCost(totals.cost)}`}
        </p>
      )}
    </section>
  );
}

/** Many runs at once: closed until one is asked for. */
function Closed({ tab }: { tab: SessionTab }) {
  const [open, setOpen] = useKept(`agents ${tab.mcpId ?? tab.id}`, false);
  const status = sessionStatus(tab);
  const { running, failed } = summarize(tab.subagents);
  const total = tab.subagents.length;
  return (
    <div className="border-b border-[var(--border-subtle)] py-1 last:border-0">
      <button
        type="button"
        aria-expanded={open}
        title={tab.cwd}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-[var(--bg-surface-hover)]"
      >
        <StatusCube color={status.color} pulse={status.pulse} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body leading-5 font-medium">{tab.title}</span>
          <span className="block truncate text-caption text-[var(--text-muted)]">
            {running > 0 ? `${running} of ${total} agents working` : `${total} ${total === 1 ? "agent" : "agents"}`}
            {failed > 0 && `, ${failed} failed`}
          </span>
        </span>
        <ChevronRight className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open && <div className="pb-1 pl-3"><Run tab={tab} heading={false} /></div>}
    </div>
  );
}

/** The agents of what is on screen, and apart from them the team they come from. */
export function AgentsTab() {
  const { tabs, mainView, settings, openNew } = useApp();
  const watched = useWatched();
  const [side, setSide] = useState<"runs" | "team">("runs");
  const runs = watched ? [] : tabs.filter((t) => t.subagents.length > 0 || t.flow);
  const designing = mainView === "flow" && !watched;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 gap-4 border-b border-[var(--border-subtle)] px-4 text-body">
        {(["runs", "team"] as const).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={side === id}
            onClick={() => setSide(id)}
            className="-mb-px border-b-2 border-transparent py-2 text-[var(--text-muted)] hover:text-[var(--text-primary)] aria-pressed:border-[var(--brand)] aria-pressed:text-[var(--text-primary)]"
          >
            {id === "runs" ? (watched ? "This session" : designing ? "This plan" : "All sessions") : `Team${settings.team.length ? ` (${settings.team.length})` : ""}`}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {side === "team" ? (
          <div className="px-2 py-1"><TeamEditor /></div>
        ) : watched ? (
          <>
            <Run key={watched.mcpId ?? watched.id} tab={watched} heading={mainView !== "chat"} />
            {watched.subagents.length === 0 && !watched.flow && (
              <Empty text="This session has no agents yet. They appear here as soon as it starts some." />
            )}
          </>
        ) : designing ? (
          <Empty text="Run this plan to see its agents at work here." />
        ) : runs.length > 0 ? (
          runs.map((tab) => <Closed key={tab.id} tab={tab} />)
        ) : (
          <Empty text="No session has agents yet.">
            {mainView !== "new" && (
              <button type="button" onClick={() => openNew()} className="mt-2 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]">
                New orchestration
              </button>
            )}
          </Empty>
        )}
      </div>
    </div>
  );
}

function Empty({ text, children }: { text: string; children?: React.ReactNode }) {
  return (
    <div className="px-2 py-6 text-center text-body leading-relaxed text-[var(--text-muted)]">
      <p>{text}</p>
      {children}
    </div>
  );
}
