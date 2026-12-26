import React, { useEffect, useRef, useState } from "react";
import { ArrowRight, CheckCircle2, Circle, Loader2 } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { startProblem } from "../lib/startProblems";
import { detectInstalledAgents } from "../lib/tauri";
import { ChatEntries } from "./ChatEntries";
import { ExtensionUiCard } from "./ExtensionUiCard";
import { SangiVoxelLogo } from "./SangiLogo";
import type { DetectedAgentInfo } from "../types/omp";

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

export function MessageStream({ started }: { started: boolean }) {
  const {
    entries,
    pendingUiRequests,
    respondToUiRequest,
    todoPhases,
    ompState,
    connectionStatus,
    connectionError,
    sendPrompt,
    reconnectOmp,
    rewindToCheckpoint,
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
  const problem = startProblem(connectionError ?? "");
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

  return (
    <div
      className={`relative flex min-h-0 flex-col overflow-hidden ${started ? "flex-1" : "shrink"}`}
    >
      {/* Subtle inline Todo progress strip */}
      {flatTodos.length > 0 && (
        <div className="relative z-10 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]/85 px-5 py-2 backdrop-blur-sm">
          <div className="mx-auto flex max-w-[var(--chat-width,760px)] flex-wrap items-center gap-x-4 gap-y-1 text-body">
            <span className="tabular-nums font-mono text-caption" style={{ color: "var(--brand)" }}>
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
        className="relative z-10 flex-1 overflow-y-auto px-6 py-6"
      >
        <div className="mx-auto max-w-[var(--chat-width,760px)]">
          {!started ? (
            /* Sangi-omp branded serene empty state */
            <div className="flex flex-col items-center text-center">
              <SangiVoxelLogo className="mb-3.5 h-12 w-12" animated />

              <h1 className="text-[22px] font-medium tracking-[-0.03em] text-[var(--text-primary)]">
                What are we building,{" "}
                <span style={{ color: "var(--brand)" }}>sangi</span>?
              </h1>

              {connectionStatus === "error" && connectionError ? (
                <div className="mt-7 w-full max-w-[470px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/90 p-4 text-left backdrop-blur-sm">
                  <div className="text-body font-medium text-[var(--text-primary)]">
                    This session could not start
                  </div>
                  <p className="mt-1 text-body leading-relaxed break-words whitespace-pre-line text-[var(--status-red)]">
                    {connectionError}
                  </p>
                  {problem === "account" && (
                    <p className="mt-2 text-body leading-relaxed text-[var(--text-secondary)]">
                      {detectedLocalAgents.length > 0
                        ? `If no account is connected yet, link one found on this device: ${detectedLocalAgents.map((a) => a.name.split(" ")[0]).join(", ")}.`
                        : "If no account is connected yet, sign in or connect a local model server."}
                    </p>
                  )}
                  <div className="mt-3.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openSettings(problem === "omp" ? "harness" : "accounts")}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-bg)] px-3 py-1.5 text-body font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
                    >
                      <span>{problem === "account" ? "Open accounts" : "Open settings"}</span>
                      <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void reconnectOmp()}
                      className="rounded-lg px-2.5 py-1.5 text-body text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      Retry
                    </button>
                  </div>
                </div>
              ) : (
                <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                  {QUIET_SUGGESTIONS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      disabled={connectionStatus !== "ready"}
                      onClick={() => void sendPrompt(item.prompt)}
                      className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)]/70 px-3.5 py-1.5 text-body text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className={settings.messageDensity === "compact" ? "space-y-3" : "space-y-5"}>
              <ChatEntries entries={entries} onRewind={(id) => void rewindToCheckpoint(id)} />

              {isWaiting && (
                <div className="flex items-center gap-2 py-1 pl-0.5 text-body text-[var(--text-muted)]">
                  <SangiVoxelLogo className="h-4 w-4" animated />
                  <span>Working…</span>
                </div>
              )}

              {connectionStatus === "error" && connectionError && (
                <div role="alert" className="flex items-center gap-3 text-body">
                  <span className="min-w-0 break-words whitespace-pre-line text-[var(--status-red)]">
                    {connectionError}
                  </span>
                  <button
                    type="button"
                    onClick={() => void reconnectOmp()}
                    className="shrink-0 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    Reconnect
                  </button>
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
