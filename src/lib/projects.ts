import type { SavedSessionSummary } from "../types/omp";

/** What the app remembers about one project folder. */
export interface ProjectSettings {
  mcp?: "off" | "read" | "develop";
  mcpPermissions?: "off" | "standard" | "bypass";
  /** omp keeps lessons about the project and gives them to its next sessions. */
  memory?: boolean;
  /** New sessions work in a git worktree of their own. */
  worktree?: boolean;
}

export type Projects = Record<string, ProjectSettings>;

/** One key per folder, however its path is written: Windows ignores case and takes both slashes. */
export function projectKey(path: string): string {
  const key = path.replace(/\\/g, "/").replace(/\/+$/, "") || "/";
  return /^([a-z]:|\/\/)/i.test(key) ? key.toLowerCase() : key;
}

export function parseProjects(raw: string | null): Projects {
  try {
    const value: unknown = JSON.parse(raw ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(([, v]) => v && typeof v === "object")
    ) as Projects;
  } catch {
    return {};
  }
}

export function patchProject(projects: Projects, path: string, patch: ProjectSettings): Projects {
  const key = projectKey(path);
  return { ...projects, [key]: { ...projects[key], ...patch } };
}

/** The project a folder belongs to: worktrees this app creates sit next to it as `app-wt-sangi-…`. */
export function projectFolder(path: string): string {
  return path.replace(/-wt-sangi-[^\\/]+[\\/]*$/, "");
}

/** The projects of saved sessions, the most recently used first. */
export function sessionProjects(sessions: SavedSessionSummary[]): string[] {
  const seen = new Map<string, string>();
  for (const { cwd } of [...sessions].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (!cwd) continue;
    const folder = projectFolder(cwd);
    if (!seen.has(projectKey(folder))) seen.set(projectKey(folder), folder);
  }
  return [...seen.values()];
}
