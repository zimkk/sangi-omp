import React, { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowRight, CheckCircle2, Circle } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { getKept, setKept } from "../lib/kept";
import { startProblem } from "../lib/startProblems";
import { providerSetup, scan } from "../lib/providerScan";
import { providerRows } from "../lib/providers";
import { sessionActivity } from "../lib/activity";
import { ActivityLine, WorkedFor, WorkingMark } from "./Activity";
import { LinkedText } from "./WebLink";
import { ChatEntries } from "./ChatEntries";
import { ExtensionUiCard } from "./ExtensionUiCard";

export function MessageStream({ started }: { started: boolean }) {
  const {
    entries,
    pendingUiRequests,
    respondToUiRequest,
    todoPhases,
    activeTab,
    connectionStatus,
    connectionError,
    reconnectOmp,
    rewindToCheckpoint,
    openSettings,
    settings,
  } = useApp();

  const scrollRef = useRef<HTMLDivElement>(null);
  // Where the reader was in this chat, unless that was at its end
  const readKey = `read ${activeTab.mcpId ?? activeTab.id}`;
  const left = useRef(getKept<number>(readKey));
  const followRef = useRef(left.current === undefined);
  const [away, setAway] = useState(false);
  const latest = () => {
    followRef.current = true;
    setAway(false);
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  };
  const activity = sessionActivity(activeTab);
  const problem = startProblem(connectionError ?? "");
  const noProvider = connectionStatus === "error" && problem === "provider";
  const [foundHere, setFoundHere] = useState<string[]>([]);

  useEffect(() => {
    if (!noProvider) return;
    let active = true;
    scan(providerSetup(settings, activeTab.cwd))
      .then((found) => {
        if (!active) return;
        setFoundHere(providerRows(found).filter((p) => p.state === "found").map((p) => p.name));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // Only what it asks for counts, not every setting
  }, [noProvider, settings.ompPath, settings.profile, settings.extraEnvText, activeTab.cwd]);

  // Follow new output only while the reader is at the bottom. Their own message, and a
  // request that needs an answer, always scroll into view.
  const lastEntryId = entries[entries.length - 1]?.id;
  const lastIsUser = entries[entries.length - 1]?.kind === "user";
  useEffect(() => {
    const at = left.current;
    left.current = undefined;
    if (at !== undefined && pendingUiRequests.length === 0) {
      if (scrollRef.current) scrollRef.current.scrollTop = at;
      return;
    }
    if (lastIsUser || pendingUiRequests.length > 0) latest();
    // In a low window the chat itself can be out of sight above the composer
    if (pendingUiRequests.length > 0) scrollRef.current?.scrollIntoView({ block: "nearest" });
  }, [lastEntryId, lastIsUser, pendingUiRequests.length]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && followRef.current) el.scrollTop = el.scrollHeight;
  }, [entries, pendingUiRequests, activity]);

  const flatTodos = todoPhases.flatMap((phase) =>
    (phase.tasks ?? []).map((t) => ({
      phase: phase.name || phase.title || "",
      label: t.content || t.title || "",
      status: t.status || "pending",
    }))
  );

  return (
    <div
      className={`relative flex flex-col overflow-hidden ${started ? "min-h-40 flex-1" : "shrink-0"}`}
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
                  <WorkingMark className="h-2.5 w-2.5" />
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
          setAway(!followRef.current);
          setKept(readKey, followRef.current ? undefined : el.scrollTop);
        }}
        className="relative z-10 flex-1 overflow-y-auto px-5 pt-5"
      >
        <div className="mx-auto max-w-[var(--chat-width,760px)]">
          {!started ? (
            <div className="flex flex-col items-center text-center">
              <h1 className="sr-only">New chat</h1>
              {connectionStatus === "error" && connectionError ? (
                <div className="mt-7 w-full max-w-[470px] rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/90 p-4 text-left backdrop-blur-sm">
                  <div className="text-body font-medium text-[var(--text-primary)]">
                    {noProvider ? "Connect a provider to start" : "This session could not start"}
                  </div>
                  {noProvider ? (
                    <p className="mt-1 text-body leading-relaxed text-[var(--text-secondary)]">
                      {foundHere.length > 0
                        ? `Sangi found ${new Intl.ListFormat("en").format(foundHere.slice(0, 4))} on this computer. Connect one of them, or any other provider you have an account or a key for.`
                        : "Sangi works with over a hundred providers. Sign in to one, paste a key, or connect a model server on this computer."}
                    </p>
                  ) : (
                    <p className="mt-1 text-body leading-relaxed break-words whitespace-pre-line text-[var(--status-red)]">
                      <LinkedText text={connectionError} />
                    </p>
                  )}
                  <div className="mt-3.5 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openSettings(problem === "omp" ? "harness" : "accounts")}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-bg)] px-3 py-1.5 text-body font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
                    >
                      <span>
                        {noProvider ? "Connect a provider" : problem === "account" ? "Open accounts" : "Open settings"}
                      </span>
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
              ) : null}
            </div>
          ) : (
            <div className={settings.messageDensity === "compact" ? "space-y-3" : "space-y-5"}>
              <ChatEntries entries={entries} onRewind={(id) => void rewindToCheckpoint(id)} />

              {activity ? (
                <ActivityLine
                  label={activity}
                  since={activeTab.workingSince}
                  hint={activeTab.ompState.isStreaming ? "Esc to stop" : undefined}
                />
              ) : (
                (activeTab.workedFor ?? 0) >= 3000 &&
                pendingUiRequests.length === 0 && <WorkedFor ms={activeTab.workedFor!} />
              )}

              {connectionStatus === "error" && connectionError && (
                <div role="alert" className="flex items-center gap-3 text-body">
                  <span className="min-w-0 break-words whitespace-pre-line text-[var(--status-red)]">
                    <LinkedText text={connectionError} />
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
      {started && away && (
        <button type="button" onClick={latest}
          className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[var(--border-default)] bg-[var(--bg-elevated)] px-4 py-2 text-caption font-medium shadow-lg hover:border-[var(--border-strong)]">
          <ArrowDown className="size-4" /> Jump to latest
        </button>
      )}
    </div>
  );
}
