import React, { useState } from "react";
import { ChevronRight, Loader2 } from "lucide-react";
import { DiffView } from "./DiffView";
import { formatDuration } from "../lib/format";
import type { ToolCallItem } from "../types/omp";

/** omp's patches name each file on an "@@:open path" line. */
function editedFiles(input: string): string {
  const files = Array.from(input.matchAll(/^@@:open (.+)$/gm), (m) => m[1].trim());
  return files.length > 0
    ? Array.from(new Set(files)).join(", ")
    : input.split("\n")[0].slice(0, 64);
}

function toolSummary(name: string, args: Record<string, unknown>): { label: string; detail: string } {
  const str = (key: string) => (typeof args[key] === "string" ? (args[key] as string) : "");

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
    case "task":
      return { label: "Subagent", detail: str("description") || str("agent") || str("role") };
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

export function ToolCallCard({ tool }: { tool: ToolCallItem }) {
  const hasDiff = Boolean(tool.diff && tool.diff.trim());
  const [expanded, setExpanded] = useState(hasDiff || tool.status === "error");
  const { label, detail } = toolSummary(tool.toolName, tool.args);
  // Restored history does not say how long a tool took
  const elapsed = (tool.finishedAt ?? tool.startedAt) - tool.startedAt;
  const duration = elapsed > 0 ? formatDuration(elapsed) : "";

  return (
    <div className="my-0.5">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="group flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] transition hover:bg-[var(--bg-surface-hover)]"
      >
        {tool.status === "running" ? (
          <Loader2
            className="h-3 w-3 shrink-0 animate-spin"
            style={{ color: "var(--brand)" }}
            strokeWidth={2}
          />
        ) : (
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{
              backgroundColor:
                tool.status === "error" ? "var(--status-red)" : "var(--status-green)",
            }}
          />
        )}

        <span className="shrink-0 font-medium text-[var(--text-primary)]">{label}</span>

        {detail && (
          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[var(--text-muted)]">
            {detail}
          </span>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {duration && (
            <span className="tabular-nums font-mono text-[10.5px] text-[var(--text-muted)]">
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

          {tool.output && !hasDiff && (
            <pre className="m-0 max-h-60 overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)] p-3 font-mono text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
              {tool.output}
            </pre>
          )}

          {!tool.output && !hasDiff && Object.keys(tool.args).length > 0 && (
            <pre className="m-0 max-h-40 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)] p-2.5 font-mono text-[11px] text-[var(--text-muted)]">
              {JSON.stringify(tool.args, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
