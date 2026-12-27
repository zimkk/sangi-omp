import { projectFolder, projectKey } from "./projects";
import type { SessionTab } from "../types/omp";

export function groupOpenTabs(tabs: SessionTab[]) {
  const groups = new Map<string, { path: string; sessions: SessionTab[] }>();
  for (const tab of tabs) {
    const path = tab.projectRoot || projectFolder(tab.cwd) || "No project";
    const key = projectKey(path);
    const group = groups.get(key) ?? { path, sessions: [] };
    group.sessions.push(tab);
    groups.set(key, group);
  }
  return [...groups.values()];
}
