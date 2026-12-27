import type { ChatEntry, LocalRun, Subagent, ToolCallItem } from "../types/omp";
import { hydrateHistoryMessages } from "./ompProtocol";

type Raw = Record<string, unknown>;

const text = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;
const count = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;
const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : undefined;

/** omp writes a thinking level after the model: "provider/model:high". */
const plainModel = (selector: string | undefined, level: string | undefined) =>
  selector && level && selector.endsWith(`:${level}`)
    ? selector.slice(0, -level.length - 1)
    : selector;

/** Replaces fields that have a value and keeps the rest. */
function merge(cur: Subagent, next: Partial<Subagent>): Subagent {
  const known = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined));
  return { ...cur, ...known };
}

const fresh = (id: string, now: number): Subagent => ({
  id,
  agent: "task",
  status: "running",
  startedAt: now,
  toolCount: 0,
  tokens: 0,
  cost: 0,
});

export const isRunning = (agent: Subagent) =>
  agent.status === "running" || agent.status === "pending";

/** Applies omp's `subagent_lifecycle` event: an agent started, or how it ended. */
export function applyLifecycle(list: Subagent[], payload: Raw, now = Date.now()): Subagent[] {
  const id = text(payload.id);
  if (!id) return list;
  const known = list.find((a) => a.id === id);
  if (payload.status !== "started") {
    // Of an agent whose session is over
    if (!known) return list;
    const ended = merge(known, { status: text(payload.status), endedAt: now });
    return list.map((a) => (a === known ? { ...ended, activity: undefined, retry: undefined } : a));
  }
  const started = merge(known && isRunning(known) ? known : fresh(id, now), {
    agent: text(payload.agent),
    description: text(payload.description),
    toolCallId: text(payload.parentToolCallId),
    index: count(payload.index),
  });
  if (!known) return [...list, started];
  if (isRunning(known)) return list.map((a) => (a === known ? started : a));
  // It runs again under the same ID, and what it used before still counts
  const earlier = {
    tokens: known.tokens + (known.earlier?.tokens ?? 0),
    cost: known.cost + (known.earlier?.cost ?? 0),
  };
  const again = { ...started, earlier, assignment: known.assignment, model: known.model };
  return [...list.filter((a) => a !== known), again];
}

/** Applies a `subagent_progress` payload, or an item of `get_subagents`, which has its shape. */
export function applyProgress(list: Subagent[], payload: Raw, now = Date.now()): Subagent[] {
  const p = record(payload.progress) ?? {};
  const id = text(p.id) ?? text(payload.id);
  if (!id) return list;
  const known = list.find((a) => a.id === id);
  const status = text(p.status) ?? text(payload.status);
  // Late news of an agent whose session is over must not bring it back
  if (!known && status !== "running" && status !== "pending") return list;
  const agent = known ?? fresh(id, now);
  const ended = !isRunning(agent);

  const retry = record(p.retryState);
  const delay = count(retry?.delayMs) ?? 0;
  const asked = Array.isArray(p.modelOverride) ? text(p.modelOverride[0]) : text(p.modelOverride);
  const next = merge(agent, {
    agent: text(payload.agent) ?? text(p.agent),
    description: text(p.description) ?? text(payload.description),
    assignment: text(payload.assignment) ?? text(p.assignment) ?? text(payload.task) ?? text(p.task),
    status: ended ? undefined : status,
    model: plainModel(text(p.resolvedModel), text(p.resolvedThinkingLevel)),
    askedModel: p.resolvedModelIsFallback === true ? asked : undefined,
    toolCallId: text(payload.parentToolCallId),
    index: count(p.index) ?? count(payload.index),
    toolCount: count(p.toolCount),
    tokens: count(p.tokens),
    cost: count(p.cost),
    durationMs: count(p.durationMs),
    error: text(record(p.retryFailure)?.errorMessage),
  });
  // These are over as soon as omp leaves them out
  const updated: Subagent = {
    ...next,
    activity: ended
      ? undefined
      : (text(p.currentToolIntent) ?? text(p.lastIntent) ?? text(p.currentTool)),
    retry:
      retry && !ended
        ? {
            attempt: count(retry.attempt) ?? 1,
            maxAttempts: count(retry.maxAttempts) ?? 1,
            until: (count(retry.startedAtMs) ?? now) + delay,
            message: text(retry.errorMessage) ?? "",
          }
        : undefined,
  };
  return known ? list.map((a) => (a === known ? updated : a)) : [...list, updated];
}

/** An agent of a saved session, as the app reads it from omp's files. */
export interface PastAgent {
  id: string;
  sessionFile: string;
  model: string | null;
  assignment: string | null;
  stopReason: string | null;
  error: string | null;
  startedAt: number;
  endedAt: number;
  toolCount: number;
  tokens: number;
  cost: number;
  local?: LocalRun;
}

/** Adds the agents of a resumed session that omp no longer reports itself. */
export function restoreAgents(list: Subagent[], past: PastAgent[]): Subagent[] {
  const restored = past
    .filter((p) => !list.some((a) => a.id === p.id))
    .map(
      (p): Subagent => ({
        id: p.id,
        agent: p.id.replace(/-\d+$/, ""),
        assignment: p.assignment ?? undefined,
        status:
          p.stopReason === "error" ? "failed" : p.stopReason === "stop" ? "completed" : "aborted",
        model: p.model ?? undefined,
        error: p.stopReason === "error" ? (p.error ?? undefined) : undefined,
        toolCount: p.toolCount,
        tokens: p.tokens,
        cost: p.cost,
        durationMs: p.endedAt - p.startedAt,
        startedAt: p.startedAt,
        endedAt: p.endedAt,
        local: p.local,
      })
    );
  return restored.length > 0 ? [...restored, ...list] : list;
}

/** Marks agents as stopped when their omp process has gone away. */
export function endAll(list: Subagent[], now = Date.now()): Subagent[] {
  return list.some(isRunning)
    ? list.map((a) =>
        isRunning(a)
          ? { ...a, status: "aborted", endedAt: now, activity: undefined, retry: undefined }
          : a
      )
    : list;
}

/** What an agent used over all its runs. */
export const agentTokens = (a: Subagent) => a.tokens + (a.earlier?.tokens ?? 0);
export const agentCost = (a: Subagent) => a.cost + (a.earlier?.cost ?? 0);

/** Totals for a session's agents. */
export function summarize(list: Subagent[]) {
  return {
    running: list.filter(isRunning).length,
    failed: list.filter((a) => a.status === "failed").length,
    tokens: list.reduce((sum, a) => sum + agentTokens(a), 0),
    cost: list.reduce((sum, a) => sum + agentCost(a), 0),
  };
}

/** One line on what an agent is doing or how it ended. */
export function agentLine(agent: Subagent, now: number): string {
  if (agent.retry) {
    const seconds = Math.max(0, Math.ceil((agent.retry.until - now) / 1000));
    const when = seconds > 0 ? ` in ${seconds}s` : "";
    return `Waiting for its provider, retry ${agent.retry.attempt} of ${agent.retry.maxAttempts}${when}`;
  }
  if (agent.status === "pending") return agent.activity || "Waiting";
  if (isRunning(agent)) return agent.activity ?? "Working";
  if (agent.status === "completed") return "Done";
  if (agent.status === "failed") return agent.error ? `Failed: ${agent.error}` : "Failed";
  return "Stopped";
}

/** One agent of a `task` call, as the lead asked for it. */
export interface Assignment {
  name: string;
  task: string;
  model?: string;
}

const steps = (value: unknown) =>
  (Array.isArray(value) ? value : [])
    .map((step) => (typeof step === "string" ? step : text(record(step)?.task)))
    .filter(Boolean)
    .map((step, i) => `${i + 1}. ${step}`)
    .join("\n");

/** The agents a `task` call asks for: several under `tasks`, or a single one. */
export function assignments(args: Record<string, unknown>): Assignment[] {
  const items = Array.isArray(args.tasks) ? args.tasks.map(record) : [args];
  return items.flatMap((item) =>
    item && (text(item.task) || steps(item.steps) || text(item.name) || text(item.agent))
      ? [
          {
            name: text(item.name) ?? text(item.agent) ?? "Agent",
            task: [text(item.task), steps(item.steps)].filter(Boolean).join("\n\n"),
            model: text(item.model),
          },
        ]
      : []
  );
}

/** What one agent read and wrote, as omp saves it. Later records can be read on their own. */
export interface AgentTranscript {
  entries: unknown[];
  nextByte: number;
  /** The records replace the ones read before. */
  reset: boolean;
}

/** The messages in an agent's records, with those other agents sent it in between. */
export function transcriptMessages(entries: unknown[]): Raw[] {
  return entries.flatMap((entry): Raw[] => {
    const e = record(entry);
    if (e?.type === "message") return [record(e.message) ?? {}];
    if (e?.type !== "custom_message" || e.customType !== "irc:incoming") return [];
    const details = record(e.details);
    const content = text(details?.message);
    return content
      ? [
          {
            role: "user",
            attribution: "agent",
            content: details?.fromParent === true ? content : `From ${details?.from}: ${content}`,
            timestamp: e.timestamp,
          },
        ]
      : [];
  });
}

/** The agent's saved messages followed by the one it is writing. */
export function agentEntries(
  messages: unknown[],
  live: Record<string, unknown> | null | undefined,
  running: boolean
): ChatEntry[] {
  const saved = messages.some(
    (m) =>
      (m as { role?: string }).role === "assistant" &&
      (m as { timestamp?: unknown }).timestamp === live?.timestamp
  );
  const writing = live && !saved;
  const entries = hydrateHistoryMessages(writing ? [...messages, live] : messages, true);
  const answered = new Set(messages.map((m) => (m as { toolCallId?: string }).toolCallId));
  const calls = (list: ToolCallItem[]) =>
    list.map((call): ToolCallItem =>
      answered.has(call.id)
        ? call
        : running
          ? { ...call, status: "running", finishedAt: undefined }
          : { ...call, status: "error", output: call.output || "Interrupted" }
    );
  // The list only grows, so its positions identify entries across reloads
  return entries.map((entry, i) => {
    const last = writing && i === entries.length - 1 && entry.kind === "assistant";
    return {
      ...entry,
      id: `agent-${i}`,
      ...(entry.kind === "assistant" ? { toolCalls: calls(entry.toolCalls) } : {}),
      ...(last ? { isStreaming: true } : {}),
    } as ChatEntry;
  });
}

const RELAY = /^Send this message to the agent (\S+), [^\n]*\n\n<message>\n([\s\S]*)\n<\/message>$/;

/** Asks the lead to pass a message on: omp itself only delivers to agents that are working. */
export function relayPrompt(agentId: string, message: string): string {
  return `Send this message to the agent ${agentId}, once, by using \`write\` on \`agent://${agentId}\` with only the text between the tags. Its answer arrives by itself; then tell me what it says.\n\n<message>\n${message}\n</message>`;
}

/** The message in such a request, to show it the way the user wrote it. */
export function parseRelay(prompt: string): { agentId: string; message: string } | null {
  const m = prompt.match(RELAY);
  return m && { agentId: m[1], message: m[2] };
}
