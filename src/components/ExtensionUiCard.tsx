import React, { useMemo, useState } from "react";
import { Check, MessageCircleQuestion, ShieldAlert, X } from "lucide-react";
import { prepareAskHtml, readAskForm } from "../lib/askForm";
import { useApp } from "../store/useAppStore";
import { parseToolApproval } from "../lib/ompProtocol";
import { agentTitle } from "../lib/localAgents";
import { assignments } from "../lib/subagents";
import { MarkdownView } from "./MarkdownView";
import type { ExtensionUiRequest } from "../types/omp";
import { LinkedText, useLinksInside } from "./WebLink";

const CARD =
  "sangi-rise my-4 overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-sm";
const PRIMARY_BUTTON =
  "inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-50";
const SECONDARY_BUTTON =
  "inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-default)] px-3 py-2 text-body font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-50";

/** The app's own tools in the answers omp offers: "Approve … for this session". */
const TOOL_WORDS: Record<string, string> = {
  local_agent: "agents like this",
  local_agent_message: "messages to agents",
  local_agent_stop: "stopping agents",
};

interface CardProps {
  request: ExtensionUiRequest;
  submitting: boolean;
  onSubmit: (payload: Record<string, unknown>) => Promise<void>;
}

/** A tool call or a plan waiting for the user's OK, with one button per answer omp takes. */
function ApprovalCard({ request, submitting, onSubmit }: CardProps) {
  const { tabs } = useApp();
  const tool = parseToolApproval(request.raw);
  const startsAgents = tool?.tool === "task" || tool?.tool === "local_agent";
  const asker = typeof request.raw.localAgent === "string" ? request.raw.localAgent : null;
  const [heading, ...rest] = (request.title ?? "").split("\n");
  const body = rest.join("\n").trim();
  const options = (request.options ?? []).map((o) => (typeof o === "string" ? o : o.value));
  // omp itself describes only the first agent of a call
  const args = useMemo(() => {
    const asking = tabs.find((t) => t.pendingUiRequests.some((q) => q.id === request.id));
    const call = asking?.entries
      .flatMap((e) => (e.kind === "assistant" ? e.toolCalls : []))
      .find((t) => t.id === request.raw.toolCallId);
    return call?.args ?? {};
  }, [request, tabs]);
  const agents = useMemo(() => (startsAgents ? assignments(args) : []), [args, startsAgents]);
  // omp puts this before the task of each agent
  const shared = startsAgents && typeof args.context === "string" ? args.context.trim() : "";
  // The teammate whose model and instructions it gets can have another name than the agent
  const as = [
    typeof args.agent === "string" && args.agent !== agents[0]?.name && `as ${args.agent}`,
    args.read_only === true && "read-only",
  ].filter(Boolean);
  // To one of its agents
  const told = agentTitle({ id: String(args.id ?? "an agent"), local: true });
  const message = tool?.tool === "local_agent_message" ? String(args.message ?? "").trim() : "";

  return (
    <div className={CARD}>
      <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5 text-body font-medium text-[var(--text-primary)]">
        <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--status-amber)]" />
        {startsAgents ? (
          <span>Start {agents.length > 1 ? `${agents.length} agents` : "an agent"}?</span>
        ) : tool?.tool === "local_agent_message" ? (
          <span>Send a message to {told}?</span>
        ) : tool?.tool === "local_agent_stop" ? (
          <span>Stop {told}?</span>
        ) : tool ? (
          <span>
            Allow{asker && ` ${agentTitle({ id: asker, local: true })} to use`}{" "}
            <code className="font-mono text-body">{tool.tool}</code>?
          </span>
        ) : (
          <span>{heading}</span>
        )}
      </div>
      <div className="flex flex-col gap-3 p-4">
        {shared && (
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2">
            <div className="text-body font-medium text-[var(--text-primary)]">
              {agents.length > 1 ? "For all agents" : "Background"}
            </div>
            <p className="mt-1 max-h-40 overflow-y-auto text-body leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
              <LinkedText text={shared} />
            </p>
          </div>
        )}
        {agents.map((agent, i) => (
          <div key={i} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2">
            <div className="flex items-center gap-1.5">
              <span className="text-body font-medium text-[var(--text-primary)]">{agent.name}</span>
              {tool?.tool === "local_agent" && as.length > 0 && (
                <span className="truncate text-caption text-[var(--text-muted)]">{as.join(", ")}</span>
              )}
            </div>
            <p className="mt-1 max-h-40 overflow-y-auto text-body leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
              <LinkedText text={agent.task} />
            </p>
          </div>
        ))}
        {startsAgents && (
          <p className="text-body text-[var(--status-amber)]">
            {tool?.tool === "task"
              ? "Agents edit files and run commands without asking you again."
              : "It runs in its provider's own program, with that program's rules: it can edit this project's files without asking you, unless you set it up without editing tools."}
          </p>
        )}
        {message && (
          <p className="max-h-72 overflow-y-auto text-body leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
            <LinkedText text={message} />
          </p>
        )}
        {typeof request.raw.browserSite === "string" && (
          <p className="text-body leading-relaxed text-[var(--text-secondary)]">
            {request.raw.browserSite.startsWith("file:")
              ? "This file is outside of the project."
              : "It can read this site and click and type on it, signed in wherever you are signed in inside Sangi's browser."}
          </p>
        )}
        {body &&
          agents.length === 0 &&
          !message &&
          (tool ? (
            <pre className="m-0 max-h-72 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-code)] p-3 font-mono text-body leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
              <LinkedText text={body} />
            </pre>
          ) : (
            <div className="max-h-96 overflow-y-auto">
              <MarkdownView content={body} />
            </div>
          ))}
        <div className="flex flex-wrap items-center gap-2">
          {options.map((value, i) => (
            <button
              key={value}
              type="button"
              disabled={submitting}
              onClick={() => void onSubmit({ value })}
              className={i === 0 ? PRIMARY_BUTTON : SECONDARY_BUTTON}
            >
              {value.replace(/local_agent(_message|_stop)?/, (name) => TOOL_WORDS[name])}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

interface AskQuestion {
  id: string;
  question: string;
  options: Array<{ label: string; description?: string }>;
  multi?: boolean;
}

/** Several multiple-choice questions at once, each with room for the user's own answer. */
function QuestionsCard({ request, submitting, onSubmit }: CardProps) {
  const questions = (
    Array.isArray(request.raw.questions) ? request.raw.questions : []
  ) as AskQuestion[];
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [custom, setCustom] = useState<Record<string, string>>({});

  const toggle = (q: AskQuestion, label: string) =>
    setPicked((cur) => {
      const mine = cur[q.id] ?? [];
      const next = mine.includes(label)
        ? mine.filter((l) => l !== label)
        : q.multi
          ? [...mine, label]
          : [label];
      return { ...cur, [q.id]: next };
    });

  const answers = questions.map((q) => {
    const customInput = custom[q.id]?.trim() || undefined;
    return {
      id: q.id,
      // One answer only for single-choice questions: what the user typed wins
      selectedOptions: customInput && !q.multi ? [] : (picked[q.id] ?? []),
      customInput,
    };
  });
  const complete = answers.every((a) => a.selectedOptions.length > 0 || a.customInput);

  return (
    <div className={CARD}>
      <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5 text-body font-medium text-[var(--text-primary)]">
        <MessageCircleQuestion className="h-4 w-4 shrink-0" style={{ color: "var(--brand)" }} />
        {request.title || "Sangi has a question"}
      </div>
      <div className="space-y-4 p-4">
        {questions.map((q) => (
          <div key={q.id} className="space-y-1.5">
            <div className="text-body font-medium text-[var(--text-primary)]"><LinkedText text={q.question} /></div>
            {q.options.map((o) => {
              const active = (picked[q.id] ?? []).includes(o.label) && (q.multi || !custom[q.id]?.trim());
              return (
                <button
                  key={o.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggle(q, o.label)}
                  className={`flex w-full flex-col rounded-lg border px-3 py-2 text-left transition ${
                    active
                      ? "border-[var(--accent-bg)] bg-[var(--bg-surface-hover)]"
                      : "border-[var(--border-subtle)] hover:border-[var(--border-default)]"
                  }`}
                >
                  <span className="text-body text-[var(--text-primary)]">{o.label}</span>
                  {o.description && (
                    <span className="text-caption text-[var(--text-muted)]">{o.description}</span>
                  )}
                </button>
              );
            })}
            <input
              type="text"
              value={custom[q.id] ?? ""}
              onChange={(e) => setCustom((cur) => ({ ...cur, [q.id]: e.target.value }))}
              placeholder="Other…"
              className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-1.5 text-body text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />
          </div>
        ))}
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void onSubmit({ cancelled: true })}
            className={SECONDARY_BUTTON}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting || !complete}
            onClick={() => void onSubmit({ answers })}
            className={PRIMARY_BUTTON}
          >
            Submit
          </button>
        </div>
      </div>
    </div>
  );
}

interface ExtensionUiCardProps {
  request: ExtensionUiRequest;
  onRespond: (id: string, payload: Record<string, unknown>) => Promise<void>;
}

export function ExtensionUiCard({ request, onRespond }: ExtensionUiCardProps) {
  const [textVal, setTextVal] = useState(request.defaultValue ?? "");
  const [selectedVal, setSelectedVal] = useState<string>(() => {
    const first = request.options?.[0];
    if (!first) return "";
    return typeof first === "string" ? first : first.value;
  });
  const [submitting, setSubmitting] = useState(false);

  const submit = async (payload: Record<string, unknown>) => {
    setSubmitting(true);
    try {
      await onRespond(request.id, payload);
    } finally {
      setSubmitting(false);
    }
  };

  const links = useLinksInside();

  // Kept as one object: a new one on each render would make React reset the form's answers
  const askInnerHtml = useMemo(
    () => (request.html ? { __html: prepareAskHtml(request.html) } : null),
    [request.html]
  );

  if (request.raw.approval === true && request.options?.length) {
    return <ApprovalCard request={request} submitting={submitting} onSubmit={submit} />;
  }
  if (request.method === "ask") {
    return <QuestionsCard request={request} submitting={submitting} onSubmit={submit} />;
  }

  const handleHtmlFormSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void submit({ data: readAskForm(e.currentTarget) });
  };

  const isQuestion = request.method !== "confirm";

  return (
    <div className="my-4 overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-sm">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5">
        <div className="flex items-center gap-2">
          {isQuestion ? (
            <MessageCircleQuestion className="h-4 w-4 shrink-0" style={{ color: "var(--brand)" }} />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--status-amber)]" />
          )}
          <span className="text-body font-medium whitespace-pre-wrap text-[var(--text-primary)]">
            <LinkedText text={request.title || (isQuestion ? "Sangi has a question" : "Confirm")} />
          </span>
        </div>
      </div>

      <div className="space-y-3 p-4">
        {request.message && (
          <p className="whitespace-pre-wrap text-body leading-relaxed text-[var(--text-secondary)]">
            <LinkedText text={request.message} />
          </p>
        )}

        {askInnerHtml && (
          <form onSubmit={handleHtmlFormSubmit} className="space-y-3">
            <div
              className="sangi-prose rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-body [&_fieldset]:my-2 [&_fieldset]:rounded-md [&_fieldset]:border [&_fieldset]:border-[var(--border-subtle)] [&_fieldset]:p-2.5 [&_input[type=text]]:w-full [&_input[type=text]]:rounded [&_input[type=text]]:border [&_input[type=text]]:border-[var(--border-default)] [&_input[type=text]]:bg-[var(--bg-input)] [&_input[type=text]]:px-2.5 [&_input[type=text]]:py-1.5 [&_label]:flex [&_label]:items-center [&_label]:gap-2 [&_label]:py-1 [&_legend]:px-1 [&_legend]:text-xs [&_legend]:font-medium [&_select]:rounded [&_select]:border [&_select]:border-[var(--border-default)] [&_select]:bg-[var(--bg-input)] [&_select]:px-2 [&_select]:py-1 [&_textarea]:w-full [&_textarea]:rounded [&_textarea]:border [&_textarea]:border-[var(--border-default)] [&_textarea]:bg-[var(--bg-input)] [&_textarea]:p-2"
              {...links}
              dangerouslySetInnerHTML={askInnerHtml}
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submit({ cancelled: true })}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-default)] px-3 py-2 text-body font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
              >
                <Check className="h-3.5 w-3.5" />
                Submit
              </button>
            </div>
          </form>
        )}

        {!request.html && request.method === "confirm" && (
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submit({ confirmed: false })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-default)] px-3 py-2 text-body font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
              {request.cancelLabel || "Deny"}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submit({ confirmed: true })}
              className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
            >
              <Check className="h-3.5 w-3.5" />
              {request.confirmLabel || "Approve"}
            </button>
          </div>
        )}

        {!request.html && request.method === "select" && request.options && (
          <div className="space-y-2">
            <div className="space-y-1.5">
              {request.options.map((opt, idx) => {
                const value = typeof opt === "string" ? opt : opt.value;
                const label = typeof opt === "string" ? opt : opt.label;
                const desc = typeof opt === "string" ? undefined : opt.description;
                const active = selectedVal === value;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setSelectedVal(value)}
                    className={`flex w-full flex-col rounded-lg border px-3 py-2 text-left transition ${
                      active
                        ? "border-[var(--accent-bg)] bg-[var(--bg-surface-hover)]"
                        : "border-[var(--border-subtle)] hover:border-[var(--border-default)]"
                    }`}
                  >
                    <span className="text-body font-medium text-[var(--text-primary)]">
                      {label}
                    </span>
                    {desc && (
                      <span className="text-caption text-[var(--text-muted)]">{desc}</span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submit({ cancelled: true })}
                className="rounded-xl border border-[var(--border-default)] px-3 py-2 text-body font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submit({ value: selectedVal })}
                className="rounded-md bg-[var(--accent-bg)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                Confirm
              </button>
            </div>
          </div>
        )}

        {!request.html &&
          request.method !== "confirm" &&
          request.method !== "select" && (
            <div className="space-y-2.5">
              <textarea
                rows={request.method === "editor" ? 5 : 2}
                value={textVal}
                onChange={(e) => setTextVal(e.target.value)}
                placeholder={request.placeholder || "Type your response…"}
                className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-2 font-mono text-body text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submit({ cancelled: true })}
                  className="rounded-xl border border-[var(--border-default)] px-3 py-2 text-body font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void submit({ value: textVal })}
                  className="rounded-md bg-[var(--accent-bg)] px-3.5 py-1.5 text-xs font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                >
                  Send response
                </button>
              </div>
            </div>
          )}
      </div>
    </div>
  );
}
