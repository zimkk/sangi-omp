import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BookmarkPlus,
  Brain,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Copy,
  Loader2,
  RotateCcw,
  Sparkles,
  Terminal,
  Wrench,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import { MarkdownView } from "./MarkdownView";
import { ToolCallCard } from "./ToolCallCard";
import { ExtensionUiCard } from "./ExtensionUiCard";
import { SangiMark } from "./TitleBar";
import { baseName, formatDuration } from "../lib/format";

function renderUserTextWithMentions(text: string) {
  const parts = text.split(/(@[A-Za-z0-9_./\\-]+)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("@") && part.length > 1) {
      return (
        <span
          key={idx}
          className="mx-0.5 inline-flex items-center rounded border border-[var(--border-default)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--text-primary)]"
        >
          {part}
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
    <div className="mb-2.5 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
      >
        <ChevronRight
          className={`h-3.5 w-3.5 text-[var(--text-muted)] transition-transform ${
            open ? "rotate-90" : ""
          }`}
        />
        <Brain className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        <span className="font-medium">
          {isStreaming ? "Thinking…" : "Thought process"}
        </span>
        {durationMs !== undefined && (
          <span className="font-mono text-[11px] text-[var(--text-muted)]">
            {formatDuration(durationMs)}
          </span>
        )}
        {isStreaming && (
          <Loader2 className="ml-auto h-3 w-3 animate-spin text-[var(--text-muted)]" />
        )}
      </button>
      {open && (
        <div className="max-h-64 overflow-y-auto border-t border-[var(--border-subtle)] px-3.5 py-2.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
          {thinking}
        </div>
      )}
    </div>
  );
}

export function MessageStream() {
  const {
    entries,
    pendingUiRequests,
    respondToUiRequest,
    todoPhases,
    activeWorkspace,
    ompState,
    ompDetectInfo,
    connectionStatus,
    connectionError,
    sendPrompt,
    setSettingsOpen,
    reconnectOmp,
    rewindToCheckpoint,
    saveTextAsArtifact,
    workflows,
    setCommandPaletteOpen,
    openManagement,
  } = useApp();

  const bottomRef = useRef<HTMLDivElement>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [entries, pendingUiRequests]);

  const flatTodos = todoPhases.flatMap((phase) =>
    (phase.tasks ?? []).map((t) => ({
      phase: phase.name || phase.title || "",
      label: t.content || t.title || "",
      status: t.status || "pending",
    }))
  );

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Todo HUD strip if omp emitted active todos */}
      {flatTodos.length > 0 && (
        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2">
          <div className="mx-auto flex max-w-[820px] flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px]">
            <span className="font-mono text-[10.5px] uppercase tracking-wider text-[var(--text-muted)]">
              Plan · {flatTodos.filter((t) => t.status === "completed").length}/{flatTodos.length}
            </span>
            {flatTodos.slice(0, 4).map((t, i) => (
              <span key={i} className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                {t.status === "completed" ? (
                  <CheckCircle2 className="h-3 w-3 text-[var(--status-green)]" />
                ) : t.status === "in_progress" ? (
                  <Loader2 className="h-3 w-3 animate-spin text-[var(--status-amber)]" />
                ) : (
                  <Circle className="h-3 w-3 text-[var(--text-muted)]" />
                )}
                <span className={t.status === "completed" ? "line-through opacity-60" : ""}>
                  {t.label}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Connection error banner */}
      {connectionStatus === "error" && connectionError && (
        <div className="border-b border-[var(--status-red)]/30 bg-[var(--status-red-bg)] px-4 py-2.5">
          <div className="mx-auto flex max-w-[820px] items-start justify-between gap-3 text-[12px]">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-red)]" />
              <div className="whitespace-pre-wrap font-mono text-[11.5px] text-[var(--text-primary)]">
                {connectionError}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => openManagement("accounts")}
                className="rounded bg-[var(--accent-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                Connect Claude / Codex / Local LLM
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="rounded border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
              >
                Settings
              </button>
              <button
                type="button"
                onClick={() => void reconnectOmp()}
                className="rounded border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
              >
                Retry
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto px-5 py-6">
        <div className="mx-auto max-w-[820px]">
          {entries.length === 0 && pendingUiRequests.length === 0 ? (
            <div className="flex flex-col items-center justify-center pt-10 pb-8 text-center">
              <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-primary)]">
                <SangiMark className="h-5 w-5" />
              </div>
              <h1 className="text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
                Sangi-omj
              </h1>
              <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                sangi oh meri jaan · Cross-platform Rust harness for{" "}
                <span className="font-mono text-[var(--text-primary)]">
                  {ompDetectInfo?.version || "omp"}
                </span>
              </p>

              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1 font-mono text-[11px] text-[var(--text-muted)]">
                  {activeWorkspace ? baseName(activeWorkspace) : "Select workspace"}
                  <span>·</span>
                  {ompState.model?.name || ompState.model?.id || "rpc-ui"}
                </span>
                <button
                  type="button"
                  onClick={() => setCommandPaletteOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1 font-mono text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-[var(--text-primary)]"
                >
                  Command Palette ⌘K
                </button>
                <button
                  type="button"
                  onClick={() => openManagement("accounts")}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-1 font-mono text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                >
                  Connect Claude / Codex / Local LLM ⌘M
                </button>
              </div>

              <div className="mt-8 grid w-full max-w-[660px] grid-cols-1 gap-2.5 sm:grid-cols-2">
                {workflows.slice(0, 4).map((wf) => (
                  <button
                    key={wf.id}
                    type="button"
                    onClick={() => void sendPrompt(wf.prompt)}
                    className="group flex flex-col items-start rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/60 p-3.5 text-left transition hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)]"
                  >
                    <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--text-primary)]">
                      <Sparkles className="h-3.5 w-3.5 text-[var(--text-muted)] transition group-hover:text-[var(--text-primary)]" />
                      {wf.name}
                    </div>
                    <div className="mt-1 line-clamp-2 text-[11.5px] text-[var(--text-muted)]">
                      {wf.description}
                    </div>
                  </button>
                ))}
              </div>

              <div className="mt-8 flex flex-wrap items-center justify-center gap-4 font-mono text-[11px] text-[var(--text-muted)]">
                <span>
                  <kbd className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5">⇧Tab</kbd>{" "}
                  modes
                </span>
                <span>
                  <kbd className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5">⌘T</kbd>{" "}
                  new tab
                </span>
                <span>
                  <kbd className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5">/</kbd>{" "}
                  commands
                </span>
                <span>
                  <kbd className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5">@</kbd>{" "}
                  files
                </span>
                <span>
                  <kbd className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5">⌘J</kbd>{" "}
                  terminal
                </span>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {entries.map((entry) => {
                if (entry.kind === "user") {
                  return (
                    <div key={entry.id} className="group flex flex-col items-end gap-1">
                      <div className="max-w-[85%] rounded-2xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap text-[var(--text-primary)]">
                        {entry.images && entry.images.length > 0 && (
                          <div className="mb-2 flex flex-wrap gap-2">
                            {entry.images.map((img, i) => (
                              <img
                                key={i}
                                src={img.dataUrl}
                                alt={img.name}
                                className="max-h-36 rounded-lg border border-[var(--border-subtle)] object-contain"
                              />
                            ))}
                          </div>
                        )}
                        {renderUserTextWithMentions(entry.text)}
                      </div>

                      <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                        {entry.checkpointId && (
                          <button
                            type="button"
                            onClick={() => void rewindToCheckpoint(entry.checkpointId!)}
                            title="Rewind conversation to this checkpoint"
                            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Rewind
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopy(entry.id, entry.text)}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                        >
                          {copiedId === entry.id ? (
                            <Check className="h-3 w-3 text-[var(--status-green)]" />
                          ) : (
                            <Copy className="h-3 w-3" />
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
                      className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)]"
                    >
                      <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] px-3 py-1.5 font-mono text-[11px] text-[var(--text-muted)]">
                        <Terminal className="h-3 w-3" />
                        <span>{entry.command || "command output"}</span>
                      </div>
                      <pre className="m-0 max-h-80 overflow-auto whitespace-pre-wrap p-3 font-mono text-[12px] leading-relaxed text-[var(--text-primary)]">
                        {entry.text}
                      </pre>
                    </div>
                  );
                }

                if (entry.kind === "system_notice") {
                  return (
                    <div
                      key={entry.id}
                      className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-[12px] ${
                        entry.level === "error"
                          ? "border-[var(--status-red)]/30 bg-[var(--status-red-bg)] text-[var(--text-primary)]"
                          : entry.level === "warn"
                            ? "border-[var(--status-amber)]/30 bg-[var(--status-amber-bg)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]"
                      }`}
                    >
                      <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-75" />
                      <span className="whitespace-pre-wrap font-mono text-[11.5px]">
                        {entry.text}
                      </span>
                    </div>
                  );
                }

                // Assistant turn
                return (
                  <div key={entry.id} className="group flex items-start gap-3">
                    <div className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-primary)]">
                      <SangiMark className="h-3 w-3" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[12px] font-medium text-[var(--text-primary)]">
                            Sangi-omj
                          </span>
                          {entry.modelName && (
                            <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                              {entry.modelName}
                            </span>
                          )}
                          {entry.isStreaming && (
                            <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-[var(--text-muted)]">
                              <Loader2 className="h-2.5 w-2.5 animate-spin" />
                              streaming
                            </span>
                          )}
                        </div>

                        {!entry.isStreaming && entry.text && (
                          <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
                            <button
                              type="button"
                              onClick={() =>
                                void saveTextAsArtifact(
                                  `artifact-${new Date().toISOString().slice(11, 19).replace(/:/g, "")}.md`,
                                  entry.text
                                )
                              }
                              title="Pin response as workspace Artifact (Plan tab)"
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                            >
                              <BookmarkPlus className="h-3 w-3" />
                              Artifact
                            </button>
                            <button
                              type="button"
                              onClick={() => handleCopy(entry.id, entry.text)}
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                            >
                              {copiedId === entry.id ? (
                                <Check className="h-3 w-3 text-[var(--status-green)]" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              {copiedId === entry.id ? "Copied" : "Copy"}
                            </button>
                          </div>
                        )}
                      </div>

                      {entry.thinking && (
                        <ThinkingBlock
                          thinking={entry.thinking}
                          durationMs={entry.thinkingDurationMs}
                          isStreaming={entry.isStreaming && !entry.text}
                        />
                      )}

                      {entry.toolCalls.length > 0 && (
                        <div className="my-1.5">
                          {entry.toolCalls.map((tool) => (
                            <ToolCallCard key={tool.id} tool={tool} />
                          ))}
                        </div>
                      )}

                      {entry.text ? (
                        <MarkdownView content={entry.text} />
                      ) : (
                        entry.isStreaming &&
                        entry.toolCalls.length === 0 &&
                        !entry.thinking && (
                          <div className="flex items-center gap-2 py-1 text-[12.5px] text-[var(--text-muted)]">
                            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--text-primary)]" />
                            <span>Waiting for omp…</span>
                          </div>
                        )
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Interactive rpc-ui cards */}
              {pendingUiRequests.map((req) => (
                <ExtensionUiCard
                  key={req.id}
                  request={req}
                  onRespond={respondToUiRequest}
                />
              ))}
            </div>
          )}
          <div ref={bottomRef} className="h-4" />
        </div>
      </div>
    </div>
  );
}
