import type { SavedSessionSummary, SessionTab } from "../types/omp";
import { sessionStage } from "./orchestration";
import { projectFolder, projectKey, sessionProjects } from "./projects";
import { groupByFolder, type FolderState } from "./sessionFolders";

/** Sessions a project shows before "Show more", and how many each click adds. */
export const RECENT_SESSIONS = 5;
export const MORE_SESSIONS = 10;

export interface ProjectGroup {
  /** The project's key; empty for sessions without a folder. */
  key: string;
  path: string | null;
  sessions: SavedSessionSummary[];
}

/** Whether any field contains the query. An empty query matches everything. */
export function matchesQuery(query: string, fields: Array<string | null | undefined>): boolean {
  const q = query.trim().toLowerCase();
  return !q || fields.some((field) => field?.toLowerCase().includes(q));
}

/**
 * Puts every session in one place: the custom folder it was moved to, else the pinned ones, else
 * its project. A project stays listed, empty, when all its sessions are elsewhere.
 */
export function groupSessions(
  sessions: SavedSessionSummary[],
  folderState: FolderState,
  pinnedPaths: string[]
) {
  const pins = new Set(pinnedPaths);
  const sorted = [...sessions].sort(
    (a, b) => Number(pins.has(b.path)) - Number(pins.has(a.path)) || b.updatedAt - a.updatedAt
  );
  const { folders, loose } = groupByFolder(folderState, sorted);

  const byKey = new Map<string, ProjectGroup>();
  for (const path of sessionProjects(sessions)) {
    byKey.set(projectKey(path), { key: projectKey(path), path, sessions: [] });
  }
  const pinned: SavedSessionSummary[] = [];
  const unplaced: ProjectGroup = { key: "", path: null, sessions: [] };
  for (const session of loose) {
    if (pins.has(session.path)) {
      pinned.push(session);
      continue;
    }
    const project = session.cwd ? byKey.get(projectKey(projectFolder(session.cwd))) : undefined;
    (project ?? unplaced).sessions.push(session);
  }
  const projects = [...byKey.values()];
  if (unplaced.sessions.length > 0) projects.push(unplaced);
  return { pinned, folders, projects };
}

/** The first `limit` sessions, and the active one even when it is further down. */
export function recentSessions(
  sessions: SavedSessionSummary[],
  limit: number,
  activeId: string | undefined
): SavedSessionSummary[] {
  const shown = sessions.slice(0, limit);
  const active = sessions.slice(limit).find((s) => s.id === activeId);
  return active ? [...shown, active] : shown;
}

/** Open sessions that run a plan, agents, or attempts at one task, until there is nothing left to see. */
export function liveOrchestrations(tabs: SessionTab[]): SessionTab[] {
  return tabs.filter(
    (tab) =>
      (tab.flow || tab.group || tab.awaitingAgents || tab.subagents.length > 0) &&
      sessionStage(tab) !== "idle"
  );
}

/** IDs of the sidebar sections the user closed. */
export function parseCollapsed(raw: string | null): string[] {
  try {
    const saved: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}
