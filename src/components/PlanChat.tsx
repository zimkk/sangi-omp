import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, ExternalLink, X } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { sessionActivity } from "../lib/activity";
import { isImeKey } from "../lib/input";
import { useKept } from "../lib/kept";
import { hasStopped, isBusy } from "../lib/orchestration";
import type { ChatEntry, SessionTab } from "../types/omp";
import { ActivityLine } from "./Activity";
import { ChatEntries } from "./ChatEntries";
import { ExtensionUiCard } from "./ExtensionUiCard";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const ICON =
  "flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]";

/** The chat that writes a plan with the user, beside the picture of it. */
export function PlanChat({
  tab,
  draftKey,
  started,
  onStart,
  onSend,
  onClose,
}: {
  /** Its session, once there is one. */
  tab?: SessionTab;
  draftKey: string;
  /** Whether there is a plan already. */
  started: boolean;
  onStart: (text: string) => Promise<unknown>;
  onSend: (tab: SessionTab, text: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const { switchTab, respondToUiRequest, reconnectOmp } = useApp();
  const [text, setText] = useKept(draftKey, "");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const busy = tab ? isBusy(tab) : false;
  const connecting = tab?.connectionStatus === "connecting";
  const down = tab && (hasStopped(tab) || tab.connectionStatus === "disconnected");

  // What was said, without the tools used on the way
  const said = useMemo(
    () =>
      (tab?.entries ?? []).flatMap((e): ChatEntry[] =>
        e.kind === "assistant"
          ? e.text.trim()
            ? [{ ...e, thinking: "", toolCalls: [] }]
            : []
          : e.kind === "command_output"
            ? []
            : [e]
      ),
    [tab?.entries]
  );

  useLayoutEffect(() => {
    const el = list.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [said, busy, tab?.pendingUiRequests.length]);

  const send = async () => {
    const message = text.trim();
    if (!message || sending) return;
    setSending(true);
    setError(null);
    try {
      if (!tab) await onStart(message);
      else if (!(await onSend(tab, message))) throw new Error("It was not sent, as this chat is not connected.");
      setText((cur) => (cur.trim() === message ? "" : cur));
      follow.current = true;
    } catch (err) {
      setError(errorText(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <aside aria-label="Plan with Sangi" className="flow-details flex w-[44%] max-w-96 shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
      <div className="flex shrink-0 items-center gap-1 py-1.5 pr-1.5 pl-4">
        <h3 className="min-w-0 flex-1 truncate text-body font-medium">Plan with Sangi</h3>
        {/* Where the chat takes the place of the picture */}
        <button type="button" onClick={onClose} className="rounded-md border border-[var(--border-default)] px-2.5 py-1 text-body text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] @min-[600px]:hidden">
          See the plan
        </button>
        {tab && (
          <button type="button" title="Open as a full chat" aria-label="Open as a full chat" onClick={() => switchTab(tab.id)} className={ICON}>
            <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.65} />
          </button>
        )}
        <button type="button" title="Hide this chat (Esc)" aria-label="Hide this chat" onClick={onClose} className={`${ICON} @max-[599px]:hidden`}>
          <X className="h-4 w-4" strokeWidth={1.65} />
        </button>
      </div>
      <div
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
        className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-2 [--chat-font-size:13px]"
      >
        {said.length === 0 && !connecting && (
          <p className="text-body leading-relaxed text-[var(--text-secondary)]">
            {started
              ? "Say what should change in this plan. Sangi updates the steps, and you can still edit each one yourself."
              : "Say what you want to get done. Sangi asks what it needs to know and draws the steps, which you can change before anything runs."}
          </p>
        )}
        <ChatEntries entries={said} />
        {tab?.pendingUiRequests.map((request) => (
          <ExtensionUiCard key={request.id} request={request} onRespond={respondToUiRequest} />
        ))}
        {tab && (busy || connecting) && tab.pendingUiRequests.length === 0 && (
          <ActivityLine label={connecting ? "Starting" : sessionActivity(tab) ?? "Thinking"} since={tab.workingSince} />
        )}
        {down && (
          <div className="space-y-1.5 text-body text-[var(--status-red)]">
            <p className="break-words">{tab.connectionError ?? "This chat is not connected."}</p>
            <button
              type="button"
              onClick={() => void reconnectOmp({ tabId: tab.id }).catch((err) => setError(errorText(err)))}
              className="rounded-md border border-[var(--border-default)] px-2.5 py-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
            >
              Reconnect
            </button>
          </div>
        )}
      </div>
      {error && <div role="alert" className="shrink-0 px-4 pt-1 text-body text-[var(--status-red)]">{error}</div>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        className="m-3 mt-1.5 flex shrink-0 items-end gap-2 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-elevated)] p-1.5 pl-3 focus-within:border-[var(--border-strong)]"
      >
        <textarea
          autoFocus
          rows={Math.min(6, Math.max(1, text.split("\n").length))}
          value={text}
          aria-label="Message about the plan"
          placeholder={tab || started ? "What should change?" : "What should get done?"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !isImeKey(e)) {
              e.preventDefault();
              void send();
            }
          }}
          className="sangi-quiet-focus min-w-0 flex-1 resize-none bg-transparent py-1 text-body leading-relaxed outline-none placeholder:text-[var(--text-muted)]"
        />
        <button
          type="submit"
          title="Send"
          aria-label="Send"
          disabled={!text.trim() || sending || (tab && tab.connectionStatus !== "ready")}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-bg)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-25"
        >
          <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.1} />
        </button>
      </form>
    </aside>
  );
}
