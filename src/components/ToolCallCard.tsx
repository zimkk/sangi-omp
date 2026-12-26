import React, { useState } from "react";
import { ChevronRight } from "lucide-react";
import { WorkingMark } from "./Activity";
import { DiffView } from "./DiffView";
import { useApp } from "../store/useAppStore";
import { browserToolSummary, isBrowserTool } from "../lib/browserTools";
import { formatDuration, justNow } from "../lib/format";
import { agentTitle } from "../lib/localAgents";
import { agentLine, assignments, isRunning } from "../lib/subagents";
import { StatusDot, agentColor, modelBadge, useNow } from "./AgentsPanel";
import type { ToolCallItem } from "../types/omp";

/** omp's patches name each file on an "@@:open path" line. */
function editedFiles(input: string): string {
  const files = Array.from(input.matchAll(/^@@:open (.+)$/gm), (m) => m[1].trim());
  return files.length > 0
    ? Array.from(new Set(files)).join(", ")
    : input.split("\n")[0].slice(0, 64);
}

function toolSummary(
  name: string,
  args: Record<string, unknown>,
  output?: string
): { label: string; detail: string } {
  const str = (key: string) => (typeof args[key] === "string" ? (args[key] as string) : "");
  if (isBrowserTool(name)) return browserToolSummary(name, args, output);

  switch (name) {
    case "read":
      return { label: "Read", detail: str("path") || str("file") };
    case "edit":
    case "ast_edit":
      return {
        label: name === "ast_edit" ? "AST Edit" : "Edit",
        detail: str("path") || str("file") || editedFiles(str("input")),
      };
    case "write":
      return { label: "Write", detail: str("path") || str("file") };
    case "bash":
      return { label: "Bash", detail: str("command").replace(/\s+/g, " ").slice(0, 88) };
    case "grep":
    case "glob":
    case "find":
      return {
        label: name.charAt(0).toUpperCase() + name.slice(1),
        detail: str("pattern") || str("query") || str("path"),
      };
    case "lsp":
      return {
        label: "LSP",
        detail: str("action") || str("operation") || str("symbol") || str("path"),
      };
    case "debug":
      return { label: "Debug", detail: str("action") || str("command") };
    case "local_agent":
    case "task": {
      const agents = assignments(args);
      return {
        label: agents.length > 1 ? `${agents.length} agents` : "Agent",
        detail: agents.map((a) => a.name).join(", "),
      };
    }
    case "local_agent_message":
      return {
        label: "Message",
        detail: `${agentTitle({ id: str("id"), local: true })}: ${str("message")}`.slice(0, 88),
      };
    case "local_agent_stop":
      return { label: "Stop", detail: agentTitle({ id: str("id"), local: true }) };
    case "wait":
      return { label: "Waited for agents", detail: "" };
    case "todo":
      return { label: "Tasks", detail: str("action") || "Updated checklist" };
    case "ask": {
      const text = str("html").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
      return { label: "Question", detail: text.slice(0, 72) };
    }
    case "web_search":
      return { label: "Search", detail: str("query") };
    case "eval":
      return { label: "Eval", detail: str("code").split("\n")[0]?.slice(0, 72) || "Kernel" };
    default:
      return {
        label: name,
        detail:
          Object.values(args)
            .find((v) => typeof v === "string")
            ?.toString()
            .slice(0, 72) ?? "",
      };
  }
}

/** The agents of a `task` call, each with its model, its state, and a way into its chat. */
function CallAgents({ tool }: { tool: ToolCallItem }) {
  const { activeTab, showAgent } = useApp();
  const mine = activeTab.subagents.filter((a) => a.toolCallId === tool.id);
  const now = useNow(mine.some(isRunning));
  const asked = assignments(tool.args);
  // omp answers with the IDs it gave them, in order
  const started = Array.from(tool.output.matchAll(/`([^`\s]+)` (?:\(job `|on )/g), (m) => m[1]);
  return (
    <div className="space-y-1.5">
      {asked.map((item, i) => {
        const agent =
          (started.length === asked.length &&
            activeTab.subagents.find((a) => a.id === started[i])) ||
          // Not answered yet, or by an older omp
          mine.find((a) => a.id.split(".").pop()!.replace(/-\d+$/, "") === item.name) ||
          mine.find((a) => (a.index ?? 0) === i);
        const model = agent?.model ?? item.model;
        return (
          <button
            key={i}
            type="button"
            disabled={!agent}
            onClick={() => agent && showAgent(activeTab.id, agent.id)}
            className="block w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-left enabled:hover:border-[var(--border-strong)]"
          >
            <span className="flex items-center gap-1.5">
              {agent && <StatusDot color={agentColor(agent)} pulse={isRunning(agent)} />}
              <span className="truncate text-body font-medium text-[var(--text-primary)]">
                {agent ? agentTitle(agent) : item.name}
              </span>
              {model && (
                <span className="truncate font-mono text-micro text-[var(--brand)]">
                  {modelBadge(model).name}
                </span>
              )}
              {agent && (
                <span className="ml-auto max-w-[45%] shrink-0 truncate text-caption text-[var(--text-muted)]">
                  {agentLine(agent, now)}
                </span>
              )}
            </span>
            <span className="mt-0.5 line-clamp-2 text-caption leading-relaxed text-[var(--text-secondary)]">
              {item.task}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function ToolCallCard({ tool }: { tool: ToolCallItem }) {
  const hasDiff = Boolean(tool.diff && tool.diff.trim());
  const isTask =
    ["task", "local_agent"].includes(tool.toolName) && assignments(tool.args).length > 0;
  const [expanded, setExpanded] = useState(
    hasDiff || isTask || tool.status === "error" || tool.toolName === "browser_screenshot"
  );
  const { label, detail } = toolSummary(tool.toolName, tool.args, tool.output);
  // Restored history does not say how long a tool took
  const elapsed = (tool.finishedAt ?? tool.startedAt) - tool.startedAt;
  const duration = elapsed > 0 ? formatDuration(elapsed) : "";

  return (
    <div className={`my-0.5 ${justNow(tool.startedAt) ? "sangi-rise" : ""}`}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="group flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-body transition hover:bg-[var(--bg-surface-hover)]"
      >
        {tool.status === "running" ? (
          <WorkingMark />
        ) : (
          <span
            // As wide as the running mark, so the line does not shift when it ends
            className="sangi-settle mx-[3px] h-1.5 w-1.5 shrink-0 rounded-full"
            style={{
              backgroundColor:
                tool.status === "error" ? "var(--status-red)" : "var(--status-green)",
            }}
          />
        )}

        <span
          className={`shrink-0 font-medium ${
            tool.status === "running" ? "sangi-shimmer" : "text-[var(--text-primary)]"
          }`}
        >
          {label}
        </span>

        {detail && (
          <span className="min-w-0 flex-1 truncate font-mono text-caption text-[var(--text-muted)]">
            {detail}
          </span>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {duration && (
            <span className="tabular-nums font-mono text-micro text-[var(--text-muted)]">
              {duration}
            </span>
          )}
          <ChevronRight
            className={`h-3 w-3 text-[var(--text-muted)] opacity-50 transition-transform group-hover:opacity-100 ${
              expanded ? "rotate-90" : ""
            }`}
            strokeWidth={1.7}
          />
        </div>
      </button>

      {expanded && (
        <div className="mt-1 mb-2 ml-2.5 space-y-2 border-l border-[var(--border-subtle)] pl-3.5">
          {hasDiff && tool.diff && <DiffView diff={tool.diff} maxHeight="340px" />}
          {isTask && <CallAgents tool={tool} />}
          {tool.images?.map((image, i) => (
            <img
              key={i}
              src={image.dataUrl}
              alt={image.name}
              className="max-h-72 max-w-full rounded-lg border border-[var(--border-subtle)] object-contain"
            />
          ))}

          {tool.output && !hasDiff && (!isTask || tool.status === "error") && (
            <pre className="m-0 max-h-60 overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)] p-3 font-mono text-caption leading-relaxed text-[var(--text-secondary)]">
              {tool.output}
            </pre>
          )}

          {!tool.output && !hasDiff && !isTask && Object.keys(tool.args).length > 0 && (
            <pre className="m-0 max-h-40 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)] p-2.5 font-mono text-caption text-[var(--text-muted)]">
              {JSON.stringify(tool.args, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
