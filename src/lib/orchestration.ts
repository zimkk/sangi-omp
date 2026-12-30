import { needsTaskTool } from "./flow";
import { readyMembers } from "./team";
import type { SessionTab } from "../types/omp";
import { isRunning } from "./subagents";

export type Stage = "needs_you" | "working" | "review" | "idle";

export const STAGES: Array<{ id: Stage; label: string }> = [
  { id: "needs_you", label: "Needs you" },
  { id: "working", label: "Working" },
  { id: "review", label: "Ready for review" },
  { id: "idle", label: "Idle" },
];

/** Whether a session has something going on that starting another one in its place would end. */
export const isBusy = (tab: SessionTab) =>
  Boolean(tab.ompState.isStreaming || tab.ompState.isCompacting || tab.awaitingAgents) ||
  tab.subagents.some(isRunning) ||
  tab.pendingUiRequests.length > 0;

/** Its engine ended or did not start, and goes on only when the user connects it again. */
export const hasStopped = (tab: SessionTab) =>
  tab.connectionStatus === "error" ||
  (tab.connectionStatus === "disconnected" && Boolean(tab.cwd && tab.connectionError));

/** Where a session stands, worked out from what omp reports rather than set by hand. */
export function sessionStage(tab: SessionTab): Stage {
  if (tab.pendingUiRequests.length > 0 || hasStopped(tab)) return "needs_you";
  if (
    tab.ompState.isStreaming ||
    tab.ompState.isCompacting ||
    tab.connectionStatus === "connecting" ||
    tab.awaitingAgents ||
    tab.subagents.some(isRunning)
  ) {
    return "working";
  }
  return tab.unread || tab.merged || (tab.review?.files.length ?? 0) > 0 ? "review" : "idle";
}

/** The stage to compare the next one with: a session that was only starting has nothing to finish. */
export function stageToLeave(tab: SessionTab): Stage {
  const stage = sessionStage(tab);
  return stage === "working" && tab.connectionStatus === "connecting" ? "idle" : stage;
}

/** The alert a stage change deserves, if any. */
export function stageAlert(before: Stage | undefined, after: Stage, failed = false): string | null {
  if (before === undefined || before === after) return null;
  if (after === "needs_you") return failed ? "Stopped with an error" : "Needs your answer";
  return before === "working" ? "Finished" : null;
}

const slashes = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "");
const isAbsolute = (path: string) => /^([a-z]:\/|\/)/i.test(path);
/** Windows paths mean the same file in any case. */
const pathKey = (path: string) => (/^[a-z]:\//i.test(path) ? path.toLowerCase() : path);

export const samePath = (a: string, b: string) => pathKey(slashes(a)) === pathKey(slashes(b));

/** Files a session has changed, as absolute paths in the main checkout. */
export function changedFiles(tab: SessionTab): string[] {
  if (tab.review) {
    const root = slashes(tab.review.mainPath);
    return tab.review.files.map((f) => `${root}/${slashes(f.path)}`);
  }
  const files = new Set<string>();
  for (const entry of tab.entries) {
    if (entry.kind !== "assistant") continue;
    for (const { toolName, args, status } of entry.toolCalls) {
      if (status !== "success" || !["edit", "ast_edit", "write"].includes(toolName)) continue;
      const input = typeof args.input === "string" ? args.input : "";
      const named = [args.path, args.file].filter((p): p is string => typeof p === "string");
      const patched = Array.from(input.matchAll(/^@@:open (.+)$/gm), (m) => m[1].trim());
      for (const raw of [...named, ...patched]) {
        const path = slashes(raw).replace(/^\.\//, "");
        if (path) files.add(isAbsolute(path) ? path : `${slashes(tab.cwd)}/${path}`);
      }
    }
  }
  return [...files];
}

export interface Overlap {
  path: string;
  tabIds: string[];
}

/** Files that several sessions changed. Attempts at the same task are meant to overlap. */
export function findOverlaps(tabs: SessionTab[]): Overlap[] {
  const byFile = new Map<string, { path: string; tabs: SessionTab[] }>();
  for (const tab of tabs) {
    for (const path of changedFiles(tab)) {
      const entry = byFile.get(pathKey(path)) ?? { path, tabs: [] };
      if (!entry.tabs.includes(tab)) entry.tabs.push(tab);
      byFile.set(pathKey(path), entry);
    }
  }
  return [...byFile.values()]
    .filter(({ tabs: owners }) =>
      owners.some((t) => owners.some((o) => o !== t && (!t.group || o.group !== t.group)))
    )
    .map(({ path, tabs: owners }) => ({ path, tabIds: owners.map((t) => t.id) }));
}

const slug = (text: string, max: number) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, max)
    .replace(/^-+|-+$/g, "");

/** A branch name for one model's attempt at a task. */
export function attemptBranch(task: string, model: string, stamp: number): string {
  const parts = [slug(task, 28) || "task", slug(model.split("/").pop() ?? "", 24), stamp.toString(36)];
  return `sangi/${parts.filter(Boolean).join("-")}`;
}

/** Splits a unified diff into one part per file. */
export function splitDiff(diff: string): Array<{ path: string; diff: string }> {
  return diff
    .split(/^(?=diff --git )/m)
    .filter((part) => part.startsWith("diff --git "))
    .map((part) => {
      const [, quote, path] =
        part.match(/^\+\+\+ ("?)b\/(.+?)\1\s*$/m) ??
        part.match(/^--- ("?)a\/(.+?)\1\s*$/m) ??
        part.match(/^diff --git "?a\/.+?"? ("?)b\/(.+?)\1\s*$/m) ??
        [];
      // git puts names with a quote or a backslash in quotes, and a backslash before each
      return { path: (quote ? path.replace(/\\(["\\])/g, "$1") : path) ?? "file", diff: part };
    });
}

/** Whether a session was meant to have agents, but omp does not let its lead start any. */
export function agentsBlocked(tab: SessionTab): boolean {
  return (
    tab.connectionStatus === "ready" &&
    tab.ompState.canStartAgents === false &&
    (tab.flow ? needsTaskTool(tab.flow, tab.team ?? []) : readyMembers(tab.team).length > 0)
  );
}

/** What Git means when files the user has not committed keep it from merging, in plain words. */
export function unsavedFiles(error: string): string | null {
  const found = /(?:Your local changes to the following files|The following untracked working tree files) would be overwritten by merge:\s*([^]*?)\s*Please (?:commit|move)/.exec(error);
  if (!found) return null;
  const files = found[1].split(/[\r\n\t]+/).map((f) => f.trim()).filter(Boolean).join(", ");
  return `Not merged: your project has changes to ${files} that are not committed. Commit or stash them, then merge again. Nothing was touched.`;
}
