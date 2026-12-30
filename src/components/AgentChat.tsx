import React, { useEffect, useMemo, useRef, useState } from "react";
import { getKept, setKept } from "../lib/kept";
import { ArrowLeft, ArrowUp, Loader2, Square } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { hydrateHistoryMessages, shouldSubmitComposerKey } from "../lib/ompProtocol";
import {
  agentEntries,
  agentLine,
  isRunning,
  transcriptMessages,
} from "../lib/subagents";
import { agentTitle } from "../lib/localAgents";
import { isImeKey } from "../lib/input";
import type { ChatEntry, SessionTab, Subagent } from "../types/omp";
import { StatusCube, agentColor, agentDuration, agentUsed, useNow } from "./AgentsPanel";
import { entryActivity } from "../lib/activity";
import { ActivityLine } from "./Activity";
import { ChatEntries } from "./ChatEntries";
import { ExtensionUiCard } from "./ExtensionUiCard";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Messages not sent yet, by tab and agent: a chat is gone from the page while another is open. */
const drafts = new Map<string, string>();

/** One agent's own chat, live, with a box to write to it. */
export function AgentChat({ tab, agent }: { tab: SessionTab; agent: Subagent }) {
  const { settings, showAgent, loadAgentTranscript, messageAgent, stopAgent, respondToUiRequest } =
    useApp();
  const [transcript, setTranscript] = useState<{ messages: unknown[]; nextByte: number } | null>(null);
  const read = useRef({ messages: [] as unknown[], nextByte: 0 });
  const loading = useRef(Promise.resolve());
  const draftKey = `${tab.id}/${agent.id}`;
  const [draft, setDraft] = useState(() => drafts.get(draftKey) ?? "");
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const readKey = `read ${tab.mcpId ?? tab.id}/${agent.id}`;
  const left = useRef(getKept<number>(readKey));
  const follow = useRef(left.current === undefined);
  const running = isRunning(agent);
  const now = useNow(running);
  const live = tab.liveAgent?.id === agent.id ? tab.liveAgent : undefined;
  const [sent, setSent] = useState<string[]>([]);
  const title = agentTitle(agent);

  useEffect(() => {
    let current = true;
    // One after the other: each continues where the last one stopped
    loading.current = loading.current.then(async () => {
      if (!current) return;
      try {
        const next = await loadAgentTranscript(tab.id, agent.id, read.current.nextByte);
        const added = transcriptMessages(next.entries);
        read.current = {
          messages: next.reset ? added : [...read.current.messages, ...added],
          nextByte: next.nextByte,
        };
        setTranscript(read.current);
        setError(null);
        const written = new Set(hydrateHistoryMessages(added, true).map((e) => e.kind === "user" && e.text));
        setSent((cur) => cur.filter((text) => !written.has(text)));
      } catch (err) {
        setError(errorText(err));
      }
    });
    return () => {
      current = false;
    };
  }, [agent.id, agent.status, agent.toolCount, live?.version, loadAgentTranscript, tab.id]);

  useEffect(() => setNote(null), [agent.status]);

  useEffect(() => {
    if (draft) drafts.set(draftKey, draft);
    else drafts.delete(draftKey);
  }, [draft, draftKey]);

  const entries = useMemo(
    () => [
      ...agentEntries(transcript?.messages ?? [], live?.message, running),
      ...sent.map((text, i): ChatEntry => ({ id: `sent-${i}`, kind: "user", text, local: true, timestamp: 0 })),
    ],
    [live?.message, running, sent, transcript]
  );

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (left.current !== undefined && transcript) {
      el.scrollTop = left.current;
      left.current = undefined;
    } else if (follow.current) el.scrollTop = el.scrollHeight;
  }, [entries, running, transcript]);

  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    setError(null);
    try {
      const way = await messageAgent(tab.id, agent.id, text);
      if (way !== "relayed") follow.current = true;
      if (way === "direct") {
        setSent((cur) => [...cur, text]);
      } else if (way === "relayed") {
        setNote("Sent through the lead, which passes it on and reports the answer in its chat.");
      }
    } catch (err) {
      setDraft((cur) => cur || text);
      setError(errorText(err));
    }
  };

  const stop = async () => {
    setNote("Stopping…");
    try {
      if (!(await stopAgent(tab.id, agent.id))) setNote("It had already finished.");
    } catch (err) {
      setNote(null);
      setError(errorText(err));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
      <header className="flex shrink-0 items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-5 py-3">
        <button
          type="button"
          onClick={() => showAgent(tab.id, null)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-body text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to lead
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <StatusCube color={agentColor(agent)} pulse={running} />
            <span className="truncate text-lead font-semibold text-[var(--text-primary)]">{title}</span>
          </div>
          <div className="truncate text-caption text-[var(--text-muted)]" title={agent.error}>
            {agentLine(agent, now)}
          </div>
        </div>
        <span className="hidden shrink-0 font-mono text-micro text-[var(--text-muted)] tabular-nums lg:block">
          {agentDuration(agent, now)} · {agentUsed(agent)}
        </span>
        {running && (
          <button
            type="button"
            onClick={() => void stop()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-body text-[var(--text-secondary)] hover:text-[var(--status-red)]"
          >
            <Square className="h-3 w-3" />
            Stop
          </button>
        )}
      </header>

      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          // Not yet where it was left
          if (left.current !== undefined) return;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          setKept(readKey, follow.current ? undefined : el.scrollTop);
        }}
        className="min-h-0 flex-1 overflow-y-auto px-6 py-6"
      >
        <div className="mx-auto max-w-[var(--chat-width,760px)] space-y-5">
          {transcript === null && !error ? (
            <Loader2 className="h-4 w-4 animate-spin text-[var(--text-muted)]" />
          ) : (
            <>
              <ChatEntries entries={entries} speaker={title} />
              {running && !tab.pendingUiRequests.some((q) => q.raw.localAgent === agent.id) && (
                <ActivityLine label={entryActivity(entries)} since={agent.startedAt} />
              )}
            </>
          )}
        </div>
      </div>

      <div className="shrink-0 px-6 pt-1 pb-4">
        <div className="mx-auto max-w-[var(--chat-width,760px)]">
          {tab.pendingUiRequests.length > 0 && (
            <div role="alert" className="max-h-[50vh] overflow-y-auto">
              <div className="text-body text-[var(--status-amber)]">
                {tab.pendingUiRequests.every((q) => q.raw.localAgent === agent.id)
                  ? `${title} needs your answer`
                  : "This session needs your answer"}
              </div>
              {tab.pendingUiRequests.map((request) => (
                <ExtensionUiCard key={request.id} request={request} onRespond={respondToUiRequest} />
              ))}
            </div>
          )}
          {(error || note) && (
            <div
              role={error ? "alert" : "status"}
              className={`mb-1.5 text-body ${error ? "text-[var(--status-red)]" : "text-[var(--text-muted)]"}`}
            >
              {error ?? note}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
            style={{ boxShadow: "var(--shadow-composer)" }}
            className="flex items-end gap-2 rounded-[22px] border border-[var(--border-default)] bg-[var(--bg-elevated)] p-2 pl-4 focus-within:border-[var(--border-strong)]"
          >
            <textarea
              rows={Math.min(8, draft.split("\n").length)}
              value={draft}
              aria-label={`Message ${title}`}
              placeholder={running || agent.local ? `Message ${title}` : `Message ${title} through the lead`}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (
                  !isImeKey(e) &&
                  shouldSubmitComposerKey(e.key, e.shiftKey, e.metaKey, e.ctrlKey, settings.sendWithCmdEnter)
                ) {
                  e.preventDefault();
                  void send();
                }
              }}
              className="sangi-quiet-focus min-w-0 flex-1 resize-none bg-transparent py-1 text-lead leading-relaxed text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
            <button
              type="submit"
              title="Send"
              disabled={!draft.trim() || tab.connectionStatus !== "ready"}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-bg)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-25"
            >
              <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.1} />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
