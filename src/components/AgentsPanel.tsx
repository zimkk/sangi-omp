import React, { useEffect, useMemo, useRef, useState } from "react";
import { SangiVoxelLogo } from "./SangiLogo";
import { Square } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { formatCost, formatTokens } from "../lib/format";
import { modelSelector, providerLabel, splitSelector } from "../lib/modelPicker";
import { runOutcome } from "../lib/flow";
import { hasStopped, sessionStage } from "../lib/orchestration";
import { agentCost, agentLine, agentTokens, isRunning, summarize } from "../lib/subagents";
import { agentTitle } from "../lib/localAgents";
import type { SessionTab, Subagent, TeamMember } from "../types/omp";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const pulses = new Map<string, boolean>();

/**
 * The brand's cube in the color of a status. Its blocks hop while there is work going on, it breathes
 * while something is waited for, and it settles once when the work is done. With an `id` it also does
 * so where it is drawn anew at that moment, like a card that moves to another column.
 */
export function StatusCube({ color, pulse, id }: { color: string; pulse?: boolean; id?: string }) {
  const on = Boolean(pulse);
  const was = useRef(id === undefined ? on : (pulses.get(id) ?? on));
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    if (was.current !== on) setEnded(!on);
    was.current = on;
    if (id !== undefined) pulses.set(id, on);
  }, [id, on]);
  const works = pulse && color !== "--status-amber";
  return (
    <span
      aria-hidden="true"
      className={`agent-cube ${pulse && !works ? "agent-cube-waiting" : ended ? "agent-cube-ended" : ""}`}
      style={{ color: 'var(' + color + ')' }}
    >
      <SangiVoxelLogo working={works} className="size-full overflow-visible" />
    </span>
  );
}

export function agentColor(agent: Subagent): string {
  if (agent.status === "pending" || agent.retry) return "--status-amber";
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

/** The state of an agent in one or two words. */
function agentState(agent: Subagent): string {
  if (agent.retry) return "Retrying";
  return { pending: "Starting", running: "Working", completed: "Done", failed: "Failed" }[agent.status as string] ?? "Stopped";
}

/** One agent at a glance. Opens its chat. */
export function AgentRow({ tabId, agent, now, title }: {
  tabId: string;
  agent: Subagent;
  now: number;
  /** The name of its step, where it has one. */
  title?: string;
}) {
  const { showAgent, stopAgent, tabs } = useApp();
  const [note, setNote] = useState<string | null>(null);
  const running = isRunning(agent);
  const asks = tabs.find((t) => t.id === tabId)?.pendingUiRequests.some((q) => q.raw.localAgent === agent.id);

  useEffect(() => setNote(null), [agent.status]);

  const stop = async () => {
    setNote("Stopping…");
    try {
      if (!(await stopAgent(tabId, agent.id))) setNote("It had already finished.");
    } catch (err) {
      setNote(errorText(err));
    }
  };

  const line = note ?? (asks ? "Needs your answer" : running ? agentLine(agent, now) : agentState(agent));
  return (
    <div className="group/agent flex items-center gap-1 rounded-lg pr-1 transition-colors hover:bg-[var(--bg-surface-hover)]">
      <button
        type="button"
        title={`Open its chat\n${agentLine(agent, now)}\n${agent.toolCount} ${agent.toolCount === 1 ? "tool" : "tools"} · ${agentUsed(agent)}`}
        onClick={() => showAgent(tabId, agent.id)}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-1.5 pl-2 text-left"
      >
        <StatusCube color={asks ? "--status-amber" : agentColor(agent)} pulse={running} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body leading-5 text-[var(--text-primary)]">{title ?? agentTitle(agent)}</span>
          <span
            className={`block truncate text-caption ${
              asks
                ? "text-[var(--status-amber)]"
                : agent.status === "failed"
                  ? "text-[var(--status-red)]"
                  : "text-[var(--text-muted)]"
            }`}
          >
            {line}
          </span>
        </span>
        <span className={`shrink-0 pr-1 text-caption text-[var(--text-muted)] tabular-nums ${running ? "group-hover/agent:hidden group-has-[:focus-visible]/agent:hidden" : ""}`}>
          {agentDuration(agent, now)}
        </span>
      </button>
      {running && (
        <button
          type="button"
          title="Stop this agent"
          aria-label={`Stop ${agentTitle(agent)}`}
          onClick={() => void stop()}
          className="hidden shrink-0 rounded-md p-1.5 text-[var(--text-muted)] group-hover/agent:block group-has-[:focus-visible]/agent:block hover:text-[var(--status-red)]"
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
  if (hasStopped(tab)) return { label: "Stopped", color: "--status-red" };
  if (tab.connectionStatus === "disconnected" && tab.cwd) {
    return { label: "Not connected", color: "--text-muted" };
  }
  if (tab.connectionStatus !== "ready") return { label: "Starting", color: "--text-muted" };
  if (tab.ompState.isStreaming) return { label: "Working", color: "--status-blue", pulse: true };
  if (tab.awaitingAgents || summarize(tab.subagents).running > 0) {
    // Amber is for what waits for the user
    return { label: "Waiting for agents", color: "--status-blue", pulse: true };
  }
  if (tab.merged) return { label: "Merged", color: "--status-green" };
  if (sessionStage(tab) !== "review") return { label: "Idle", color: "--text-muted" };
  const outcome = runOutcome(tab.flow, tab.subagents);
  if (outcome === "failed") return { label: "A step failed", color: "--status-red" };
  return outcome === "stopped"
    ? { label: "Stopped", color: "--text-muted" }
    : { label: "Done", color: "--status-green" };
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
