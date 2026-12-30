import React, { useLayoutEffect, useRef, useState } from "react";
import { PopoverPanel, holds, useDismiss } from "./Popover";
import type { Subagent } from "../types/omp";
import { visibleAgents, MAX_INLINE } from "../lib/agentStrip";
import { Square } from "lucide-react";
import { agentTitle } from "../lib/localAgents";
import { isImeKey } from "../lib/input";
import { useApp } from "../store/useAppStore";
import { agentsBlocked } from "../lib/orchestration";
import { agentLine, isRunning } from "../lib/subagents";
import { StatusCube, agentColor, useNow } from "./AgentsPanel";

const chip = "inline-flex max-w-44 shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1 text-caption font-medium";
const link = "shrink-0 rounded-lg px-2 py-1 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]";
const moreChip = "shrink-0 rounded-full px-2.5 py-1 text-caption tabular-nums text-[var(--text-secondary)]";

function AgentLinks({ agents, now, onOpen }: {
  agents: Subagent[];
  now: number;
  onOpen: (id: string) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [count, setCount] = useState(0);
  const first = agents.slice(0, MAX_INLINE);
  const names = JSON.stringify(first.map(agentTitle));

  useLayoutEffect(() => {
    const container = row.current!;
    const sizes = measure.current!;
    const update = () => {
      const widths = Array.from(sizes.children, el => el.getBoundingClientRect().width);
      const more = widths.pop()!;
      const gap = parseFloat(getComputedStyle(container).columnGap) * (container.getBoundingClientRect().width / (container.clientWidth || 1));
      setCount(visibleAgents(widths, agents.length, container.getBoundingClientRect().width, gap, more));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(container);
    observer.observe(sizes);
    return () => observer.disconnect();
  }, [names, agents.length]);

  return (
    <div ref={row} role="group" aria-label="Session agents" className="relative flex min-w-0 flex-1 items-center gap-1.5">
      <div aria-hidden="true" className="invisible absolute inset-x-0 top-0 h-0 overflow-hidden">
        <div ref={measure} className="flex w-max">
          {first.map(agent => (
            <span key={agent.id} className={chip}>
              <span className="size-4 shrink-0" />
              <span className="truncate">{agentTitle(agent)}</span>
            </span>
          ))}
          <span className={moreChip}>+{agents.length} more</span>
        </div>
      </div>
      {first.slice(0, count).map(agent => (
        <button type="button" key={agent.id} onClick={() => onOpen(agent.id)}
          className={chip + " hover:bg-[var(--bg-surface-hover)]"}
          title={agentTitle(agent) + " · " + agentLine(agent, now)}>
          <StatusCube color={agentColor(agent)} pulse={isRunning(agent)} />
          <span className="truncate">{agentTitle(agent)}</span>
          <span className="sr-only">{agentLine(agent, now)}</span>
        </button>
      ))}
      {agents.length > count && (
        <MoreAgents agents={agents.slice(count)} now={now} onOpen={onOpen} />
      )}
    </div>
  );
}

function MoreAgents({ agents, now, onOpen }: {
  agents: Subagent[]; now: number; onOpen: (id: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  useDismiss(root, open, byKey => {
    setOpen(false);
    if (byKey) trigger.current?.focus();
  });
  const filter = query.trim().toLowerCase();
  const matches = open ? agents.filter(a => agentTitle(a).toLowerCase().includes(filter)) : [];
  return (
    <div ref={root} className="relative shrink-0" onBlur={e => {
      // No target is no other place: WebKit gives none for a click on a button
      if (e.relatedTarget && !holds(e.currentTarget, e.relatedTarget)) setOpen(false);
    }}>
      <button type="button" tabIndex={0} ref={trigger} aria-expanded={open}
        className={moreChip + " hover:bg-[var(--bg-surface-hover)]"}
        onClick={() => { setQuery(""); setOpen(!open); }}>
        +{agents.length} more
      </button>
      {open && (
        <PopoverPanel className="w-64 border border-[var(--border-subtle)] p-1.5">
          {(agents.length > 7 || query) && (
            <input type="search" aria-label="Find agent" placeholder="Find agent" value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter" && matches.length && !isImeKey(e)) {
                  e.preventDefault();
                  onOpen(matches[0].id);
                }
              }}
              className="mb-1 w-full appearance-none rounded-lg bg-[var(--bg-input)] px-3 py-2 text-body" />
          )}
          <div role="group" aria-label="More agents" className="max-h-64 overflow-y-auto">
            {matches.map(agent => (
              <button data-item key={agent.id} type="button" tabIndex={0} onClick={() => onOpen(agent.id)}
                title={agentTitle(agent) + " · " + agentLine(agent, now)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-body hover:bg-[var(--bg-surface-hover)]">
                <StatusCube color={agentColor(agent)} pulse={isRunning(agent)} />
                <span className="truncate">{agentTitle(agent)}</span>
                <span className="sr-only">{agentLine(agent, now)}</span>
              </button>
            ))}
            {!matches.length && <p className="p-2 text-caption text-[var(--text-muted)]">No matching agents</p>}
          </div>
        </PopoverPanel>
      )}
    </div>
  );
}

/** Above the message box: the agents of this session, one click away from their chats. */
export function AgentStrip() {
  const { activeTab, showAgent, stopEverything, openFlow, openBoard } = useApp();
  const changed = activeTab.review?.files.length ?? 0;
  const { subagents } = activeTab;
  const running = subagents.filter(isRunning);
  const now = useNow(running.length > 0);
  const blocked = agentsBlocked(activeTab);
  if (subagents.length === 0 && !blocked && !activeTab.flow && changed === 0) return null;
  const shown = [...subagents].sort(
    (a, b) => Number(isRunning(b)) - Number(isRunning(a)) || b.startedAt - a.startedAt
  );

  return (
    <div className="relative z-20 shrink-0 px-6 pb-1.5">
      <div className="mx-auto max-w-[var(--chat-width,760px)] space-y-1.5">
        {blocked && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-body text-[var(--status-amber)]">
            <span className="min-w-0 flex-1">
              Subagents are unavailable in this session. You can still chat with the lead.
            </span>
          </div>
        )}
        {(subagents.length > 0 || activeTab.flow || changed > 0) && (
          <div className="flex items-center gap-1.5">
            {subagents.length > 0 ? (
              <AgentLinks key={activeTab.id} agents={shown} now={now}
                onOpen={(id) => showAgent(activeTab.id, id)} />
            ) : (
              <span className="flex-1" />
            )}
            {(subagents.length > 0 || activeTab.flow) && (
              <button type="button" title="See its agents and steps as a picture" onClick={() => openFlow(activeTab.id)} className={link}>
                Flow
              </button>
            )}
            {changed > 0 && (
              <button type="button" title="See and merge what this session changed in its separate copy" onClick={() => openBoard(activeTab.id)} className={link}>
                Review {changed} {changed === 1 ? "file" : "files"}
              </button>
            )}
            {running.length > 0 && (
              <button
                type="button"
                title="Stop the lead and all its agents"
                onClick={() => void stopEverything(activeTab.id)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-caption text-[var(--text-muted)] hover:text-[var(--status-red)]"
              >
                <Square className="h-3 w-3" />
                Stop all
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
