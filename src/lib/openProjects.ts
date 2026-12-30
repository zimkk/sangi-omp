import { projectFolder, projectKey } from "./projects";
import type { SessionTab } from "../types/omp";

/** The folder of a session's project, which is not its own while it works in a separate copy. */
export const projectOf = (tab: Pick<SessionTab, "projectRoot" | "cwd">) =>
  tab.projectRoot || projectFolder(tab.cwd);

/** Where new work of a session's project runs: in the folder a separate copy was made of, else where it is. */
export const runFolder = (tab: Pick<SessionTab, "cwd">) => projectFolder(tab.cwd);

/** Folder names, with the folder above where two are the same. */
export function shortNames(paths: string[]): Map<string, string> {
  const parts = (path: string) => path.split(/[\\/]+/).filter(Boolean);
  const last = (path: string) => parts(path).slice(-1)[0] ?? path;
  return new Map(
    paths.map((path) => {
      const same = paths.filter((p) => last(p).toLowerCase() === last(path).toLowerCase());
      return [path, same.length > 1 ? parts(path).slice(-2).join("/") : last(path)];
    })
  );
}

export function groupOpenTabs(tabs: SessionTab[]) {
  const groups = new Map<string, { path: string; sessions: SessionTab[] }>();
  for (const tab of tabs) {
    const path = projectOf(tab) || "No project";
    const key = projectKey(path);
    const group = groups.get(key) ?? { path, sessions: [] };
    group.sessions.push(tab);
    groups.set(key, group);
  }
  return [...groups.values()];
}
