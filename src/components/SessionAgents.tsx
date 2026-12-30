import React from "react";
import { ChevronRight } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { useKept } from "../lib/kept";
import { agentTitle } from "../lib/localAgents";
import { agentLine, isRunning } from "../lib/subagents";
import type { SessionTab } from "../types/omp";
import { StatusCube, agentColor, agentDuration, useNow } from "./AgentsPanel";

const FEW = 8;

/** Whether the agents of a session are shown below it. The same wherever the session is listed. */
export const useAgentsOpen = (tab?: SessionTab) =>
  useKept(`sidebar agents ${tab?.mcpId ?? tab?.id ?? "none"}`, false);

/** The small arrow before a session that has agents. */
export function AgentsArrow({ tab, className = "" }: { tab: SessionTab; className?: string }) {
  const [open, setOpen] = useAgentsOpen(tab);
  const count = tab.subagents.length;
  const label = `${open ? "Hide" : "Show"} the ${count === 1 ? "agent" : `${count} agents`} of ${tab.title}`;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={label}
      title={label}
      onClick={() => setOpen(!open)}
      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] ${className}`}
    >
      <ChevronRight className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-90" : ""}`} strokeWidth={1.75} />
    </button>
  );
}

/** The chats of a session's agents, one click away. */
export function SessionAgents({ tab }: { tab: SessionTab }) {
  const { showAgent, openAgent, mainView, activeTabId } = useApp();
  const [open] = useAgentsOpen(tab);
  const [all, setAll] = useKept(`sidebar all agents ${tab.mcpId ?? tab.id}`, false);
  const now = useNow(open && tab.subagents.some(isRunning));
  if (!open || tab.subagents.length === 0) return null;
  const sorted = [...tab.subagents].sort(
    (a, b) => Number(isRunning(b)) - Number(isRunning(a)) || b.startedAt - a.startedAt
  );
  const shown = all || sorted.length <= FEW + 1 ? sorted : sorted.slice(0, FEW);
  return (
    <div role="group" aria-label={`Agents of ${tab.title}`} className="ml-4 space-y-0.5 border-l border-[var(--border-subtle)] py-0.5 pr-1 pl-2">
      {shown.map((agent) => {
        const active =
          mainView === "chat" && tab.id === activeTabId && openAgent?.tabId === tab.id && openAgent.agentId === agent.id;
        return (
          <button
            key={agent.id}
            type="button"
            aria-current={active ? "true" : undefined}
            title={`${agentTitle(agent)}\n${agentLine(agent, now)}`}
            onClick={() => showAgent(tab.id, agent.id)}
            className={`flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-caption transition-colors ${
              active
                ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            <StatusCube color={agentColor(agent)} pulse={isRunning(agent)} />
            <span className="min-w-0 flex-1 truncate">{agentTitle(agent)}</span>
            <span className="sr-only">{agentLine(agent, now)}</span>
            <span aria-hidden="true" className="shrink-0 text-micro text-[var(--text-muted)] tabular-nums">
              {agentDuration(agent, now)}
            </span>
          </button>
        );
      })}
      {shown.length < sorted.length && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="w-full rounded-md px-1.5 py-1 text-left text-caption text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        >
          Show all {sorted.length}
        </button>
      )}
    </div>
  );
}
