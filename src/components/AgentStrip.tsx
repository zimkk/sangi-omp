import React from "react";
import { Square } from "lucide-react";
import { agentTitle } from "../lib/localAgents";
import { useApp } from "../store/useAppStore";
import { agentsBlocked } from "../lib/orchestration";
import { agentLine, isRunning } from "../lib/subagents";
import { StatusDot, agentColor, modelBadge, useNow } from "./AgentsPanel";

/** Above the message box: the agents of this session, one click away from their chats. */
export function AgentStrip() {
  const { activeTab, showAgent, stopEverything, settings, updateSettings, reconnectOmp } = useApp();
  const { subagents, ompState } = activeTab;
  const running = subagents.filter(isRunning);
  const now = useNow(running.length > 0);
  const blocked = agentsBlocked(activeTab);
  if (subagents.length === 0 && !blocked) return null;
  const shown = [...subagents].sort(
    (a, b) => Number(isRunning(b)) - Number(isRunning(a)) || b.startedAt - a.startedAt
  );

  return (
    <div className="relative z-20 shrink-0 px-6 pb-1.5">
      <div className="mx-auto max-w-[var(--chat-width,760px)] space-y-1.5">
        {blocked && (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-body text-[var(--status-amber)]">
            <span className="min-w-0 flex-1">
              {settings.ompExtensions
                ? "The lead cannot start agents here. One of your omp extensions has switched them off."
                : "The lead cannot start agents here: omp does not offer them in this session."}
            </span>
            {settings.ompExtensions && (
              <button
                type="button"
                disabled={ompState.isStreaming}
                onClick={() => {
                  updateSettings({ ...settings, ompExtensions: false });
                  void reconnectOmp();
                }}
                className="shrink-0 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-40"
              >
                Run without extensions
              </button>
            )}
          </div>
        )}
        {subagents.length > 0 && (
          <div className="flex items-center gap-1.5">
            <div className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto">
              {shown.map((agent) => (
                <button
                  key={agent.id}
                  type="button"
                  title={`Open ${agentTitle(agent)}: ${agentLine(agent, now)}`}
                  onClick={() => showAgent(activeTab.id, agent.id)}
                  className="flex max-w-64 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1 text-caption hover:border-[var(--border-strong)]"
                >
                  <StatusDot color={agentColor(agent)} pulse={isRunning(agent)} />
                  <span className="truncate font-medium text-[var(--text-primary)]">{agentTitle(agent)}</span>
                  {agent.model && (
                    <span className="truncate font-mono text-micro text-[var(--text-muted)]">
                      {modelBadge(agent.model).name}
                    </span>
                  )}
                </button>
              ))}
            </div>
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
