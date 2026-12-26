import React, { useState } from "react";
import { splitPicked } from "../lib/browser";
import { BookmarkPlus, Check, ChevronRight, Copy, Loader2, RotateCcw, SquareMousePointer, Terminal } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { formatDuration } from "../lib/format";
import { agentTitle, parseReport } from "../lib/localAgents";
import { parseRelay } from "../lib/subagents";
import { MarkdownView } from "./MarkdownView";
import { SangiVoxelLogo } from "./SangiLogo";
import { ToolCallCard } from "./ToolCallCard";
import type { ChatEntry } from "../types/omp";

const REPORT_LINES = { completed: "has reported", failed: "failed", aborted: "was stopped" };
const REPORT_COLORS = { completed: "--status-green", failed: "--status-red", aborted: "--text-muted" };

/** What an agent outside of omp told the lead. omp's own agents report without a message. */
function AgentReport({ agentId, status, report }: NonNullable<ReturnType<typeof parseReport>>) {
  const { activeTab, showAgent } = useApp();
  const [open, setOpen] = useState(false);
  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-body">
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left text-[var(--text-secondary)]"
        >
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: `var(${REPORT_COLORS[status]})` }}
          />
          <span className="truncate">
            <span className="font-medium text-[var(--text-primary)]">
              {agentTitle({ id: agentId, local: true })}
            </span>{" "}
            {REPORT_LINES[status]}
          </span>
          <ChevronRight
            className={`h-3 w-3 shrink-0 text-[var(--text-muted)] transition-transform ${open ? "rotate-90" : ""}`}
          />
        </button>
        {activeTab.subagents.some((a) => a.id === agentId) && (
          <button
            type="button"
            onClick={() => showAgent(activeTab.id, agentId)}
            className="shrink-0 text-caption text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            Open chat
          </button>
        )}
      </div>
      {open && (
        <div className="max-h-96 overflow-y-auto border-t border-[var(--border-subtle)] px-3 py-2">
          <MarkdownView content={report} />
        </div>
      )}
    </div>
  );
}

function renderUserTextWithMentions(text: string) {
  const parts = text.split(/(@(?:"[^"\n]+"|[A-Za-z0-9_./\\-]+))/g);
  return parts.map((part, idx) => {
    if (part.startsWith("@") && part.length > 1) {
      return (
        <span
          key={idx}
          className="mx-0.5 inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-body"
          style={{
            backgroundColor: "var(--brand-soft)",
            color: "var(--brand)",
          }}
        >
          {part.replace(/^@"(.+)"$/, "@$1")}
        </span>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function ThinkingBlock({
  thinking,
  durationMs,
  isStreaming,
}: {
  thinking: string;
  durationMs?: number;
  isStreaming: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div className="mb-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-md py-1 text-body text-[var(--text-muted)] transition hover:text-[var(--text-secondary)]"
      >
        <ChevronRight
          className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-90" : ""}`}
          strokeWidth={1.7}
        />
        <span className={isStreaming ? "sangi-shimmer" : ""}>
          {isStreaming ? "Thinking" : "Thought"}
        </span>
        {durationMs !== undefined && (
          <span className="tabular-nums font-mono text-caption opacity-70">
            {formatDuration(durationMs)}
          </span>
        )}
      </button>
      {open && (
        <div
          className="mt-1.5 max-h-64 overflow-y-auto border-l pl-3.5 font-mono text-caption leading-relaxed whitespace-pre-wrap text-[var(--text-muted)]"
          style={{ borderColor: "var(--border-strong)" }}
        >
          {thinking}
        </div>
      )}
    </div>
  );
}

/** The messages of a chat, whether with the lead or with one of its agents. */
export function ChatEntries({
  entries,
  onRewind,
}: {
  entries: ChatEntry[];
  onRewind?: (checkpointId: string) => void;
}) {
  const { saveTextAsArtifact } = useApp();
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1400);
  };

  return (
    <>
    {entries.map((entry) => {
      const report = entry.kind === "user" ? parseReport(entry.text) : null;
      if (report) return <AgentReport key={entry.id} {...report} />;

      if (entry.kind === "user") {
        const relay = parseRelay(entry.text);
        const { text, labels } = splitPicked(relay?.message ?? entry.text);
        return (
          <div key={entry.id} className="group flex flex-col items-end">
            <div className="max-w-[85%] rounded-2xl bg-[var(--bg-user-msg)] px-4 py-2.5 text-lead leading-relaxed break-words whitespace-pre-wrap text-[var(--text-primary)]">
              {entry.images && entry.images.length > 0 && (
                <div className="mb-2.5 flex flex-wrap gap-2">
                  {entry.images.map((img, i) => (
                    <img
                      key={i}
                      src={img.dataUrl}
                      alt={img.name}
                      className="max-h-40 rounded-lg border border-[var(--border-subtle)] object-contain"
                    />
                  ))}
                </div>
              )}
              {relay && (
                <div className="mb-1 text-caption text-[var(--text-muted)]">To {relay.agentId}</div>
              )}
              {labels.length > 0 && (
                <div className="mb-1.5 flex flex-wrap gap-1.5">
                  {labels.map((label, i) => (
                    <span
                      key={i}
                      className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-[var(--brand-soft)] px-1.5 py-0.5 text-caption text-[var(--brand)]"
                    >
                      <SquareMousePointer className="h-3 w-3 shrink-0" strokeWidth={1.7} />
                      <span className="truncate">{label}</span>
                    </span>
                  ))}
                </div>
              )}
              {renderUserTextWithMentions(text)}
            </div>

            <div className="mt-1 flex items-center gap-2 px-1 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
              {onRewind && entry.checkpointId && !entry.local && (
                <button
                  type="button"
                  onClick={() => onRewind(entry.checkpointId!)}
                  className="inline-flex items-center gap-1 text-caption text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <RotateCcw className="h-3 w-3" strokeWidth={1.65} />
                  Rewind
                </button>
              )}
              <button
                type="button"
                onClick={() => handleCopy(entry.id, text)}
                className="inline-flex items-center gap-1 text-caption text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                {copiedId === entry.id ? (
                  <Check className="h-3 w-3 text-[var(--status-green)]" />
                ) : (
                  <Copy className="h-3 w-3" strokeWidth={1.65} />
                )}
                {copiedId === entry.id ? "Copied" : "Copy"}
              </button>
            </div>
          </div>
        );
      }

      if (entry.kind === "command_output") {
        return (
          <div
            key={entry.id}
            className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)]/95 backdrop-blur-xs"
          >
            <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] px-3 py-1.5 font-mono text-caption text-[var(--text-muted)]">
              <Terminal className="h-3 w-3" style={{ color: "var(--brand)" }} strokeWidth={1.7} />
              <span>{entry.command || "output"}</span>
            </div>
            <pre className="m-0 max-h-80 overflow-auto whitespace-pre-wrap p-3.5 font-mono text-body leading-relaxed text-[var(--text-secondary)]">
              {entry.text}
            </pre>
          </div>
        );
      }

      if (entry.kind === "system_notice") {
        return (
          <div
            key={entry.id}
            className="border-l-2 py-0.5 pl-3 font-mono text-body whitespace-pre-wrap text-[var(--text-secondary)]"
            style={{
              borderColor:
                entry.level === "error"
                  ? "var(--status-red)"
                  : entry.level === "warn"
                    ? "var(--status-amber)"
                    : "var(--brand)",
            }}
          >
            {entry.text}
          </div>
        );
      }

      // Assistant turn
      return (
        <div key={entry.id} className="group pl-0.5">
          {entry.thinking && (
            <ThinkingBlock
              thinking={entry.thinking}
              durationMs={entry.thinkingDurationMs}
              isStreaming={
                entry.isStreaming && !entry.text && entry.toolCalls.length === 0
              }
            />
          )}

          {entry.toolCalls.length > 0 && (
            <div className="my-2 space-y-1">
              {entry.toolCalls.map((tool) => (
                <ToolCallCard key={tool.id} tool={tool} />
              ))}
            </div>
          )}

          {entry.text && (
            <div className={`mt-1.5 ${entry.isStreaming ? "sangi-writing" : ""}`}>
              <MarkdownView content={entry.text} />
            </div>
          )}

          {!entry.isStreaming && entry.text && (
            <div className="mt-2.5 flex items-center gap-3 text-caption text-[var(--text-muted)] opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
              <button
                type="button"
                onClick={() => handleCopy(entry.id, entry.text)}
                className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
              >
                {copiedId === entry.id ? (
                  <Check className="h-3 w-3 text-[var(--status-green)]" />
                ) : (
                  <Copy className="h-3 w-3" strokeWidth={1.65} />
                )}
                {copiedId === entry.id ? "Copied" : "Copy"}
              </button>
              <button
                type="button"
                onClick={() =>
                  void saveTextAsArtifact(
                    `artifact-${new Date().toISOString().slice(11, 19).replace(/:/g, "")}.md`,
                    entry.text
                  )
                }
                className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
              >
                <BookmarkPlus className="h-3 w-3" strokeWidth={1.65} />
                Save artifact
              </button>
              {entry.modelName && (
                <span className="ml-auto font-mono text-micro opacity-65">
                  {entry.modelName}
                </span>
              )}
            </div>
          )}
        </div>
      );
    })}
    </>
  );
}
