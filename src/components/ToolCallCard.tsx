import React, { useState } from "react";
import {
  Bug,
  CheckCircle2,
  ChevronRight,
  Code2,
  Cpu,
  FileCode,
  FileEdit,
  FilePlus,
  Globe,
  ListTodo,
  Loader2,
  Search,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import { DiffView } from "./DiffView";
import { formatDuration } from "../lib/format";
import type { ToolCallItem } from "../types/omp";

function toolMeta(name: string, args: Record<string, unknown>) {
  const str = (key: string) => (typeof args[key] === "string" ? (args[key] as string) : "");

  switch (name) {
    case "read":
      return { icon: FileCode, label: "Read", summary: str("path") || str("file") };
    case "edit":
    case "ast_edit":
      return {
        icon: FileEdit,
        label: name === "ast_edit" ? "AST Edit" : "Edit",
        summary: str("path") || str("file") || str("input").split("\n")[0]?.slice(0, 60) || "",
      };
    case "write":
      return { icon: FilePlus, label: "Write", summary: str("path") || str("file") };
    case "bash":
      return {
        icon: Terminal,
        label: "Bash",
        summary: str("command").replace(/\s+/g, " ").slice(0, 84),
      };
    case "grep":
    case "glob":
    case "find":
      return {
        icon: Search,
        label: name.charAt(0).toUpperCase() + name.slice(1),
        summary: str("pattern") || str("query") || str("path"),
      };
    case "lsp":
      return {
        icon: Code2,
        label: "LSP",
        summary: str("action") || str("operation") || str("symbol") || str("path"),
      };
    case "debug":
      return { icon: Bug, label: "Debug", summary: str("action") || str("command") };
    case "task":
      return {
        icon: Cpu,
        label: "Subagent",
        summary: str("description") || str("agent") || str("role"),
      };
    case "todo":
      return { icon: ListTodo, label: "Todo", summary: str("action") || "Update plan" };
    case "web_search":
      return { icon: Globe, label: "Search", summary: str("query") };
    case "eval":
      return { icon: Code2, label: "Eval", summary: str("code").split("\n")[0]?.slice(0, 72) || "Kernel cell" };
    default:
      return {
        icon: Wrench,
        label: name,
        summary: Object.values(args)
          .find((v) => typeof v === "string")
          ?.toString()
          .slice(0, 72) ?? "",
      };
  }
}

export function ToolCallCard({ tool }: { tool: ToolCallItem }) {
  const hasDiff = Boolean(tool.diff && tool.diff.trim());
  const [expanded, setExpanded] = useState(hasDiff || tool.status === "error");
  const meta = toolMeta(tool.toolName, tool.args);
  const Icon = meta.icon;
  const duration = tool.finishedAt ? formatDuration(tool.finishedAt - tool.startedAt) : "";

  return (
    <div className="my-2 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] transition-colors hover:border-[var(--border-default)]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px]"
      >
        <ChevronRight
          className={`h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${
            expanded ? "rotate-90" : ""
          }`}
        />
        <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
        <span className="font-medium text-[var(--text-primary)]">{meta.label}</span>
        {meta.summary && (
          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[var(--text-muted)]">
            {meta.summary}
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {duration && (
            <span className="font-mono text-[11px] text-[var(--text-muted)]">{duration}</span>
          )}
          {tool.status === "running" && (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--status-amber)]" />
          )}
          {tool.status === "success" && (
            <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-green)]" />
          )}
          {tool.status === "error" && (
            <XCircle className="h-3.5 w-3.5 text-[var(--status-red)]" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="space-y-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]/50 p-3">
          {Object.keys(tool.args).length > 0 && (
            <div>
              <div className="mb-1 text-[10.5px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Arguments
              </div>
              <pre className="max-h-40 overflow-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-code)] p-2.5 font-mono text-[11.5px] text-[var(--text-secondary)]">
                {JSON.stringify(tool.args, null, 2)}
              </pre>
            </div>
          )}

          {hasDiff && tool.diff && (
            <div>
              <div className="mb-1 text-[10.5px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Diff
              </div>
              <DiffView diff={tool.diff} maxHeight="320px" />
            </div>
          )}

          {tool.output && !hasDiff && (
            <div>
              <div className="mb-1 text-[10.5px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                Output
              </div>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md border border-[var(--border-subtle)] bg-[var(--bg-code)] p-2.5 font-mono text-[11.5px] leading-relaxed text-[var(--text-primary)]">
                {tool.output}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
