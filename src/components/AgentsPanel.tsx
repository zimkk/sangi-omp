import React, { useEffect, useMemo, useState } from "react";
import { Bot, Square } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { baseName, formatCost, formatTokens } from "../lib/format";
import { modelSelector, providerLabel, splitSelector } from "../lib/modelPicker";
import { sessionStage } from "../lib/orchestration";
import { agentCost, agentLine, agentTokens, isRunning, summarize } from "../lib/subagents";
import { PROGRAM_LABELS, agentTitle } from "../lib/localAgents";
import type { SessionTab, Subagent, TeamMember } from "../types/omp";
import { TeamEditor } from "./TeamEditor";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function StatusDot({ color, pulse }: { color: string; pulse?: boolean }) {
  return (
    <span
      className={`h-1.5 w-1.5 shrink-0 rounded-full ${pulse ? "sangi-ping" : ""}`}
      style={{ backgroundColor: `var(${color})`, color: `var(${color})` }}
    />
  );
}

export function agentColor(agent: Subagent): string {
  if (isRunning(agent)) return "--status-blue";
  if (agent.status === "completed") return "--status-green";
  return agent.status === "failed" ? "--status-red" : "--text-muted";
}

export function agentDuration(agent: Subagent, now: number): string {
  const ms = isRunning(agent)
    ? now - agent.startedAt
    : (agent.durationMs ?? (agent.endedAt ?? agent.startedAt) - agent.startedAt);
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

/** What an agent used. A provider's own program runs on the user's plan and may give no price. */
export function agentUsed(agent: Subagent): string {
  const cost = agentCost(agent);
  const price = cost > 0 || !agent.local ? ` · ${formatCost(cost)}` : "";
  return `${formatTokens(agentTokens(agent))} tok${price}`;
}

export function modelBadge(model: string): { name: string; provider: string | null } {
  const parts = splitSelector(model);
  return parts
    ? { name: parts.id, provider: providerLabel(parts.provider) }
    : { name: model, provider: null };
}

/** An agent's model, and what is out of the ordinary: omp ran it on another one than it was asked
 * to, or another program runs it. */
export function ModelBadge({ agent }: { agent: Subagent }) {
  if (!agent.model) return null;
  const { name, provider } = modelBadge(agent.model);
  if (agent.local) {
    const { kind, replaces } = agent.local;
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-micro">
        <span className="truncate font-mono text-[var(--brand)]">{name}</span>
        <span
          className={`truncate ${replaces ? "text-[var(--status-amber)]" : "text-[var(--text-muted)]"}`}
          title={`Runs in the ${PROGRAM_LABELS[kind]} program on this computer${replaces ? `, because Sangi could not run ${replaces}` : ""}`}
        >
          {replaces ? `fallback in ${PROGRAM_LABELS[kind]}` : `in ${PROGRAM_LABELS[kind]}`}
        </span>
      </span>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-micro">
      <span className="truncate font-mono text-[var(--brand)]">{name}</span>
      {agent.askedModel ? (
        <span className="truncate text-[var(--status-amber)]">
          instead of {modelBadge(agent.askedModel).name}
        </span>
      ) : (
        provider && <span className="truncate text-[var(--text-muted)]">{provider}</span>
      )}
    </span>
  );
}

/** One agent at a glance. Opens its chat. */
export function AgentRow({ tabId, agent, now }: { tabId: string; agent: Subagent; now: number }) {
  const { showAgent, stopAgent } = useApp();
  const [note, setNote] = useState<string | null>(null);
  const running = isRunning(agent);

  useEffect(() => setNote(null), [agent.status]);

  const stop = async () => {
    setNote("Stopping…");
    try {
      if (!(await stopAgent(tabId, agent.id))) setNote("It had already finished.");
    } catch (err) {
      setNote(errorText(err));
    }
  };

  return (
    <div className="flex items-start gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 hover:border-[var(--border-strong)]">
      <button
        type="button"
        title="Open its chat"
        onClick={() => showAgent(tabId, agent.id)}
        className="min-w-0 flex-1 space-y-1 text-left"
      >
        <span className="flex items-center gap-1.5">
          <StatusDot color={agentColor(agent)} pulse={running} />
          <span className="truncate text-body font-medium text-[var(--text-primary)]">{agentTitle(agent)}</span>
        </span>
        <ModelBadge agent={agent} />
        <span
          className={`line-clamp-2 text-caption break-words ${agent.status === "failed" ? "text-[var(--status-red)]" : "text-[var(--text-secondary)]"}`}
        >
          {note ?? agentLine(agent, now)}
        </span>
        <span className="block font-mono text-micro text-[var(--text-muted)] tabular-nums">
          {agentDuration(agent, now)} · {agent.toolCount} {agent.toolCount === 1 ? "tool" : "tools"} ·{" "}
          {agentUsed(agent)}
        </span>
      </button>
      {running && (
        <button
          type="button"
          title="Stop this agent"
          onClick={() => void stop()}
          className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--status-red)]"
        >
          <Square className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

export function sessionStatus(tab: SessionTab): { label: string; color: string; pulse?: boolean } {
  if (tab.pendingUiRequests.length > 0) return { label: "Needs you", color: "--status-amber" };
  if (tab.connectionStatus === "error") return { label: "Error", color: "--status-red" };
  if (tab.connectionStatus === "disconnected" && tab.cwd) {
    return { label: "Not connected", color: "--text-muted" };
  }
  if (tab.connectionStatus !== "ready") return { label: "Starting", color: "--text-muted" };
  if (tab.ompState.isStreaming) return { label: "Working", color: "--status-blue", pulse: true };
  if (tab.awaitingAgents || summarize(tab.subagents).running > 0) {
    return { label: "Waiting for agents", color: "--status-blue", pulse: true };
  }
  return { label: sessionStage(tab) === "review" ? "Done" : "Idle", color: "--status-green" };
}

/** Working agents first, then the latest, each followed by the agents it started. */
function agentTree(all: Subagent[]): Subagent[] {
  const isChild = (a: Subagent, parent: string) =>
    a.id.startsWith(`${parent}.`) && !a.id.slice(parent.length + 1).includes(".");
  const sorted = [...all].sort(
    (a, b) => Number(isRunning(b)) - Number(isRunning(a)) || b.startedAt - a.startedAt
  );
  const withChildren = (a: Subagent): Subagent[] => [
    a,
    ...sorted.filter((c) => isChild(c, a.id)).flatMap(withChildren),
  ];
  return sorted.filter((a) => !all.some((p) => isChild(a, p.id))).flatMap(withChildren);
}

function SessionCard({ tab, now }: { tab: SessionTab; now: number }) {
  const { activeTabId, switchTab } = useApp();
  const status = sessionStatus(tab);
  const totals = summarize(tab.subagents);
  const model = tab.ompState.model;
  const agents = agentTree(tab.subagents);

  return (
    <section
      className={`rounded-xl border bg-[var(--bg-subtle)] p-2 ${
        tab.id === activeTabId ? "border-[var(--border-strong)]" : "border-[var(--border-subtle)]"
      }`}
    >
      <button
        type="button"
        onClick={() => switchTab(tab.id)}
        title="Go to this session"
        className="block w-full px-1 text-left"
      >
        <span className="flex items-center gap-1.5">
          <StatusDot color={status.color} pulse={status.pulse} />
          <span className="min-w-0 flex-1 truncate text-body font-medium text-[var(--text-primary)]">
            {tab.title}
          </span>
          <span className="shrink-0 text-micro text-[var(--text-muted)]">{status.label}</span>
        </span>
        <span className="mt-0.5 flex items-center gap-1.5 text-micro text-[var(--text-muted)]">
          <span className="truncate">{model ? (model.name ?? model.id) : "No model"}</span>
          <span>·</span>
          <span className="truncate" title={[tab.cwd, ...tab.extraDirs].join("\n")}>
            {baseName(tab.projectRoot ?? tab.cwd)}
            {tab.extraDirs.length > 0 && ` +${tab.extraDirs.length}`}
          </span>
        </span>
      </button>

      {agents.length > 0 && (
        <>
          <div className="mt-2 mb-1 px-1 font-mono text-micro text-[var(--text-muted)] tabular-nums">
            {agents.length} {agents.length === 1 ? "agent" : "agents"} · {totals.running} working
            {totals.failed > 0 && ` · ${totals.failed} failed`} · {formatTokens(totals.tokens)} tok ·{" "}
            {formatCost(totals.cost)}
          </div>
          <div className="ml-1.5 space-y-1 border-l border-[var(--border-default)] pl-2">
            {agents.map((agent) => (
              // omp names the agents of an agent "Parent.Child"
              <div key={agent.id} style={{ marginLeft: `${(agent.id.split(".").length - 1) * 12}px` }}>
                <AgentRow tabId={tab.id} agent={agent} now={now} />
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}

/** Picks one model of any connected provider. */
export function ModelSelect({
  label,
  value = "",
  exclude = [],
  only,
  team = [],
  forAgent = false,
  onPick,
}: {
  /** Shown while no model is picked. */
  label: string;
  value?: string;
  exclude?: string[];
  /** Limits the list to these models. */
  only?: string[];
  /** Agents to offer besides models, picked as `member:<id>`. */
  team?: TeamMember[];
  /** Offers what an agent can run on rather than what a lead can. */
  forAgent?: boolean;
  onPick: (selector: string) => void;
}) {
  const { availableModels: ofLead, agentModels } = useApp();
  const availableModels = forAgent ? agentModels : ofLead;
  const groups = useMemo(() => {
    const byProvider = new Map<string, Array<{ selector: string; name: string }>>();
    for (const m of availableModels) {
      const selector = modelSelector(m);
      if (exclude.includes(selector) || (only && !only.includes(selector))) continue;
      const provider = providerLabel(m.provider);
      const names = byProvider.get(provider) ?? [];
      byProvider.set(provider, [...names, { selector, name: m.name ?? m.id }]);
    }
    return [...byProvider];
  }, [availableModels, exclude, only]);

  return (
    <select
      value={value}
      aria-label={label}
      onChange={(e) => onPick(e.target.value)}
      className="min-w-0 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-caption text-[var(--text-secondary)] outline-none"
    >
      <option value="">{label}</option>
      {team.length > 0 && (
        <optgroup label="Your team">
          {team.map((m) => (
            <option key={m.id} value={`member:${m.id}`}>
              {m.name}
            </option>
          ))}
        </optgroup>
      )}
      {value.startsWith("member:") && !team.some((m) => `member:${m.id}` === value) && (
        <option value={value}>An agent no longer in your team</option>
      )}
      {splitSelector(value) && !availableModels.some((m) => modelSelector(m) === value) && (
        <option value={value}>{modelBadge(value).name}</option>
      )}
      {groups.map(([provider, models]) => (
        <optgroup key={provider} label={provider}>
          {models.map((m) => (
            <option key={m.selector} value={m.selector}>
              {m.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/** The time, ticking each second while `active`. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** Every open session, and the agents each one has started. */
export function AgentsPanel() {
  const { tabs, setMainView } = useApp();
  const now = useNow(tabs.some((t) => t.subagents.some(isRunning)));

  return (
    <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
      <div className="flex gap-1.5">
        {(["board", "flow"] as const).map((view) => (
          <button
            key={view}
            type="button"
            onClick={() => setMainView(view)}
            className="flex-1 rounded-md border border-[var(--border-subtle)] py-1 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            {view === "board" ? "Open board" : "Open flow"}
          </button>
        ))}
      </div>
      {tabs.map((tab) => (
        <SessionCard key={tab.id} tab={tab} now={now} />
      ))}
      {tabs.every((t) => t.subagents.length === 0) && (
        <div className="flex items-start gap-2 px-1 py-2 text-caption leading-relaxed text-[var(--text-muted)]">
          <Bot className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>
            No agents yet. Set up a team below, then ask for work as usual: the lead hands jobs to
            the team, and every agent appears here with its own chat.
          </span>
        </div>
      )}
      <TeamEditor />
    </div>
  );
}
