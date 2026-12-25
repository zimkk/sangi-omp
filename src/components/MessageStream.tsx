import React, { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Copy,
  Loader2,
  RotateCcw,
  Terminal,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import { detectInstalledAgents } from "../lib/tauri";
import { MarkdownView } from "./MarkdownView";
import { ToolCallCard } from "./ToolCallCard";
import { ExtensionUiCard } from "./ExtensionUiCard";
import { SangiVoxelLogo, VoxelWatermark } from "./SangiLogo";
import { baseName, formatDuration } from "../lib/format";
import type { DetectedAgentInfo } from "../types/omp";

function renderUserTextWithMentions(text: string) {
  const parts = text.split(/(@[A-Za-z0-9_./\\-]+)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("@") && part.length > 1) {
      return (
        <span
          key={idx}
          className="mx-0.5 inline-flex items-center rounded-md px-1.5 py-0.5 font-mono text-[12px]"
          style={{
            backgroundColor: "var(--brand-soft)",
            color: "var(--brand)",
          }}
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
    <div className="mb-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-md py-1 text-[12.5px] text-[var(--text-muted)] transition hover:text-[var(--text-secondary)]"
      >
        <ChevronRight
          className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-90" : ""}`}
          strokeWidth={1.7}
        />
        <span>{isStreaming ? "Thinking" : "Thought"}</span>
        {durationMs !== undefined && (
          <span className="tabular-nums font-mono text-[11px] opacity-70">
            {formatDuration(durationMs)}
          </span>
        )}
        {isStreaming && (
          <Loader2
            className="h-3 w-3 animate-spin"
            style={{ color: "var(--brand)" }}
            strokeWidth={1.8}
          />
        )}
      </button>
      {open && (
        <div
          className="mt-1.5 max-h-64 overflow-y-auto border-l pl-3.5 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-[var(--text-muted)]"
          style={{ borderColor: "var(--border-strong)" }}
        >
          {thinking}
        </div>
      )}
    </div>
  );
}

const QUIET_SUGGESTIONS = [
  {
    label: "Explain this codebase",
    prompt: "Give me a concise architectural overview of this repository and its key entry points.",
  },
  {
    label: "Review git diff",
    prompt: "Inspect my uncommitted git diff and flag any bugs, edge cases, or cleanup opportunities.",
  },
  {
    label: "Draft PLAN.md",
    prompt: "Analyze this repository and write a clear implementation plan in PLAN.md before making edits.",
  },
];

export function MessageStream() {
  const {
    entries,
    pendingUiRequests,
    respondToUiRequest,
    todoPhases,
    activeWorkspace,
    ompState,
    connectionStatus,
    connectionError,
    sendPrompt,
    reconnectOmp,
    rewindToCheckpoint,
    saveTextAsArtifact,
    openSettings,
    settings,
  } = useApp();

  const scrollRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  // The run is going but no reply or tool shows it yet
  const last = entries[entries.length - 1];
  const isWaiting =
    Boolean(ompState.isStreaming) &&
    pendingUiRequests.length === 0 &&
    !(
      last?.kind === "assistant" &&
      (last.isStreaming || last.toolCalls.some((tc) => tc.status === "running"))
    );
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [detectedLocalAgents, setDetectedLocalAgents] = useState<DetectedAgentInfo[]>([]);

  useEffect(() => {
    let active = true;
    detectInstalledAgents(settings.ompPath || undefined)
      .then((list) => {
        if (active) {
          setDetectedLocalAgents(list.filter((a) => a.signedInLocally || a.linkedInOmp));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [settings.ompPath, connectionStatus]);

  // Follow new output only while the reader is at the bottom. Their own message, and a
  // request that needs an answer, always scroll into view.
  const lastEntryId = entries[entries.length - 1]?.id;
  const lastIsUser = entries[entries.length - 1]?.kind === "user";
  useEffect(() => {
    if (lastIsUser || pendingUiRequests.length > 0) followRef.current = true;
  }, [lastEntryId, lastIsUser, pendingUiRequests.length]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && followRef.current) el.scrollTop = el.scrollHeight;
  }, [entries, pendingUiRequests, isWaiting]);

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
    setTimeout(() => setCopiedId(null), 1400);
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Animated faded isometric voxel watermark loop on the chat background */}
      <VoxelWatermark
        isStreaming={Boolean(ompState.isStreaming)}
        enabled={settings.watermarkEnabled}
        animated={settings.watermarkAnimated}
        intensity={settings.watermarkIntensity}
      />

      {/* Subtle inline Todo progress strip */}
      {flatTodos.length > 0 && (
        <div className="relative z-10 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/85 px-5 py-2 backdrop-blur-sm">
          <div className="mx-auto flex max-w-[760px] flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
            <span className="tabular-nums font-mono text-[11px]" style={{ color: "var(--brand)" }}>
              {flatTodos.filter((t) => t.status === "completed").length}/{flatTodos.length} tasks
            </span>
            {flatTodos.slice(0, 4).map((t, i) => (
              <span key={i} className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                {t.status === "completed" ? (
                  <CheckCircle2 className="h-3 w-3 text-[var(--status-green)]" strokeWidth={1.75} />
                ) : t.status === "in_progress" ? (
                  <Loader2
                    className="h-3 w-3 animate-spin"
                    style={{ color: "var(--brand)" }}
                    strokeWidth={1.75}
                  />
                ) : (
                  <Circle className="h-3 w-3 text-[var(--text-muted)]" strokeWidth={1.75} />
                )}
                <span className={t.status === "completed" ? "text-[var(--text-muted)] line-through" : ""}>
                  {t.label}
                </span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          followRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="relative z-10 flex-1 overflow-y-auto px-6 py-8"
      >
        <div className="mx-auto max-w-[760px]">
          {entries.length === 0 && pendingUiRequests.length === 0 ? (
            /* Sangi-omp branded serene empty state */
            <div className="flex min-h-[58vh] flex-col items-center justify-center text-center">
              <SangiVoxelLogo className="mb-3.5 h-12 w-12" animated />

              <h1 className="text-[22px] font-medium tracking-[-0.03em] text-[var(--text-primary)]">
                What are we building,{" "}
                <span style={{ color: "var(--brand)" }}>sangi</span>?
              </h1>

              <p className="mt-1.5 text-[13px] text-[var(--text-muted)]">
                {activeWorkspace ? baseName(activeWorkspace) : "Select a workspace"}
                {ompState.model?.name || ompState.model?.id ? (
                  <>
                    <span className="mx-1.5 opacity-40">·</span>
                    <span>{ompState.model?.name || ompState.model?.id}</span>
                  </>
                ) : null}
              </p>

              {connectionStatus === "error" && connectionError ? (
                <div className="mt-7 w-full max-w-[470px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/90 p-4 text-left backdrop-blur-sm">
                  <div className="text-[13px] font-medium text-[var(--text-primary)]">
                    {detectedLocalAgents.length > 0
                      ? `Detected ${detectedLocalAgents.map((a) => a.name.split(" ")[0]).join(", ")} on this device`
                      : "Connect a model account to begin"}
                  </div>
                  <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                    {detectedLocalAgents.length > 0
                      ? "Link any of your detected subscriptions or local LLM servers into Sangi-omp with one click."
                      : "Sign in with your Claude Pro/Max or Codex subscription via omp, or connect a local Ollama / LM Studio server."}
                  </p>
                  <div className="mt-3.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openSettings("accounts")}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-bg)] px-3 py-1.5 text-[12px] font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
                    >
                      <span>Review detected agents</span>
                      <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void reconnectOmp()}
                      className="rounded-lg px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      Retry
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-7 flex flex-wrap items-center justify-center gap-2">
                  {QUIET_SUGGESTIONS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      disabled={connectionStatus !== "ready"}
                      onClick={() => void sendPrompt(item.prompt)}
                      className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-3.5 py-1.5 text-[12.5px] text-[var(--text-secondary)] backdrop-blur-xs transition hover:border-[var(--border-strong)] hover:bg-[var(--brand-soft)] hover:text-[var(--text-primary)]"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className={settings.messageDensity === "compact" ? "space-y-4" : "space-y-7"}>
              {entries.map((entry) => {
                if (entry.kind === "user") {
                  return (
                    <div key={entry.id} className="group">
                      <div className="rounded-xl border border-[var(--brand)]/15 bg-[var(--bg-user-msg)] px-4 py-3 text-[14px] leading-relaxed whitespace-pre-wrap text-[var(--text-primary)] backdrop-blur-xs">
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
                        {renderUserTextWithMentions(entry.text)}
                      </div>

                      <div className="mt-1 flex items-center gap-2 px-1 opacity-0 transition group-hover:opacity-100">
                        {entry.checkpointId && !entry.local && (
                          <button
                            type="button"
                            onClick={() => void rewindToCheckpoint(entry.checkpointId!)}
                            className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          >
                            <RotateCcw className="h-3 w-3" strokeWidth={1.65} />
                            Rewind
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopy(entry.id, entry.text)}
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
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
                      <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] px-3 py-1.5 font-mono text-[11px] text-[var(--text-muted)]">
                        <Terminal className="h-3 w-3" style={{ color: "var(--brand)" }} strokeWidth={1.7} />
                        <span>{entry.command || "output"}</span>
                      </div>
                      <pre className="m-0 max-h-80 overflow-auto whitespace-pre-wrap p-3.5 font-mono text-[12px] leading-relaxed text-[var(--text-secondary)]">
                        {entry.text}
                      </pre>
                    </div>
                  );
                }

                if (entry.kind === "system_notice") {
                  return (
                    <div
                      key={entry.id}
                      className="border-l-2 py-0.5 pl-3 font-mono text-[12px] whitespace-pre-wrap text-[var(--text-secondary)]"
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

                    {entry.text ? (
                      <div className="mt-1.5">
                        <MarkdownView content={entry.text} />
                      </div>
                    ) : (
                      entry.isStreaming &&
                      entry.toolCalls.length === 0 &&
                      !entry.thinking && (
                        <div className="flex items-center gap-2 py-1 text-[13px] text-[var(--text-muted)]">
                          <SangiVoxelLogo className="h-4 w-4" animated />
                          <span>Thinking…</span>
                        </div>
                      )
                    )}

                    {!entry.isStreaming && entry.text && (
                      <div className="mt-2.5 flex items-center gap-3 text-[11px] text-[var(--text-muted)] opacity-0 transition group-hover:opacity-100">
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
                          <span className="ml-auto font-mono text-[10.5px] opacity-65">
                            {entry.modelName}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {isWaiting && (
                <div className="flex items-center gap-2 py-1 pl-0.5 text-[13px] text-[var(--text-muted)]">
                  <SangiVoxelLogo className="h-4 w-4" animated />
                  <span>Working…</span>
                </div>
              )}

              {pendingUiRequests.map((req) => (
                <ExtensionUiCard
                  key={req.id}
                  request={req}
                  onRespond={respondToUiRequest}
                />
              ))}
            </div>
          )}
          <div className="h-4" />
        </div>
      </div>
    </div>
  );
}
