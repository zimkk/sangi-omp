import { isBrowserTool } from "./browserTools";
import { isRunning } from "./subagents";
import type { ChatEntry, SessionTab } from "../types/omp";

const TOOL_WORDS: Record<string, string> = {
  read: "Reading",
  edit: "Editing",
  ast_edit: "Editing",
  write: "Writing a file",
  bash: "Running a command",
  python: "Running code",
  eval: "Running code",
  debug: "Debugging",
  grep: "Searching the code",
  glob: "Searching the code",
  find: "Searching the code",
  lsp: "Checking the code",
  web_search: "Searching the web",
  fetch: "Reading a page",
  todo: "Planning",
  task: "Starting agents",
  local_agent: "Starting agents",
  local_agent_message: "Messaging an agent",
  ask: "Asking you",
};

const toolWords = (name: string) =>
  TOOL_WORDS[name] ?? (isBrowserTool(name) ? "Using the browser" : "Working");

/** What a run is doing, from the last thing it put in the chat. */
export function entryActivity(entries: ChatEntry[]): string {
  const last = entries[entries.length - 1];
  if (last?.kind !== "assistant") return "Thinking";
  const running = last.toolCalls.filter((t) => t.status === "running").pop();
  if (running) return toolWords(running.toolName);
  return last.isStreaming && last.text ? "Writing" : "Thinking";
}

/** Whether a session's lead is at work, which is what the clock beside its activity counts. */
export const isAtWork = (tab: Pick<SessionTab, "ompState" | "awaitingAgents">) =>
  Boolean(tab.ompState.isStreaming || tab.ompState.isCompacting || tab.awaitingAgents);

/** What to say a session is doing, or null when it does nothing or waits for the user. */
export function sessionActivity(
  tab: Pick<
    SessionTab,
    "ompState" | "awaitingAgents" | "pendingUiRequests" | "entries" | "subagents"
  >
): string | null {
  if (!isAtWork(tab) || tab.pendingUiRequests.length > 0) return null;
  if (tab.ompState.isCompacting) return "Tidying up the conversation";
  const agents = tab.subagents.filter(isRunning).length;
  if (tab.awaitingAgents) {
    return agents > 1 ? `Waiting for ${agents} agents` : "Waiting for an agent";
  }
  return entryActivity(tab.entries);
}

/** Notes when a session's work starts, and how long it took once it is over. */
export function clockRun(before: SessionTab, after: SessionTab, now: number): SessionTab {
  const working = isAtWork(after);
  if (working === isAtWork(before)) return after;
  if (working) return { ...after, workingSince: now, workedFor: undefined };
  // One that broke off has not finished anything
  const finished = after.connectionStatus !== "error" && after.connectionStatus !== "disconnected";
  return {
    ...after,
    workingSince: undefined,
    workedFor: finished && before.workingSince ? now - before.workingSince : undefined,
  };
}

/** A running clock: whole seconds, then minutes, so that it does not flicker. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`;
}
