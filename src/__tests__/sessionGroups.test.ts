import { describe, expect, it } from "bun:test";
import { EMPTY_FOLDERS, addFolder, moveSession } from "../lib/sessionFolders";
import {
  groupSessions,
  liveOrchestrations,
  matchesQuery,
  parseCollapsed,
  recentSessions,
} from "../lib/sessionGroups";
import type { SavedSessionSummary, SessionTab, Subagent } from "../types/omp";

const session = (id: string, cwd: string | null, updatedAt: number): SavedSessionSummary => ({
  id,
  path: `/sessions/${id}.jsonl`,
  title: id,
  cwd,
  updatedAt,
  messageCount: 1,
  model: null,
});
const ids = (list: SavedSessionSummary[]) => list.map((s) => s.id);

describe("session groups", () => {
  it("groups by project, latest first, with worktrees under their project", () => {
    const { projects } = groupSessions(
      [
        session("old", "E:\\Work\\App", 1),
        session("other", "/work/other", 3),
        session("tree", "e:/work/app-wt-sangi-fix-1a", 4),
        session("lost", null, 9),
      ],
      EMPTY_FOLDERS,
      []
    );
    expect(projects.map((p) => [p.path, ids(p.sessions)])).toEqual([
      ["e:/work/app", ["tree", "old"]],
      ["/work/other", ["other"]],
      [null, ["lost"]],
    ]);
  });

  it("shows each session once: folder before pin before project", () => {
    const a = session("a", "/app", 1);
    const b = session("b", "/app", 2);
    const c = session("c", "/app", 3);
    const d = session("d", "/app", 4);
    let folders = addFolder(EMPTY_FOLDERS, "f", "Work");
    folders = moveSession(moveSession(folders, a.path, "f"), d.path, "f");
    const groups = groupSessions([a, b, c, d], folders, [a.path, b.path]);
    // Pinned ones lead inside a folder too
    expect(ids(groups.folders[0].sessions)).toEqual(["a", "d"]);
    expect(ids(groups.pinned)).toEqual(["b"]);
    expect(ids(groups.projects[0].sessions)).toEqual(["c"]);
  });

  it("keeps a project whose sessions are all pinned", () => {
    const a = session("a", "/app", 1);
    const { projects } = groupSessions([a], EMPTY_FOLDERS, [a.path]);
    expect(projects).toEqual([{ key: "/app", path: "/app", sessions: [] }]);
  });

  it("limits a list without hiding the active session", () => {
    const list = ["a", "b", "c", "d"].map((id, i) => session(id, "/app", 9 - i));
    expect(ids(recentSessions(list, 2, undefined))).toEqual(["a", "b"]);
    expect(ids(recentSessions(list, 2, "b"))).toEqual(["a", "b"]);
    expect(ids(recentSessions(list, 2, "d"))).toEqual(["a", "b", "d"]);
    expect(ids(recentSessions(list, Infinity, "d"))).toEqual(["a", "b", "c", "d"]);
  });

  it("matches any field in any case", () => {
    expect(matchesQuery("  ", [null])).toBe(true);
    expect(matchesQuery(" LOGIN ", [null, "Fix login"])).toBe(true);
    expect(matchesQuery("login", [undefined, "Parser"])).toBe(false);
  });

  it("survives damaged storage", () => {
    for (const raw of [null, "", "nope", "null", "{}"]) expect(parseCollapsed(raw)).toEqual([]);
    expect(parseCollapsed('["pinned",3,"project:/app"]')).toEqual(["pinned", "project:/app"]);
  });
});

describe("live orchestrations", () => {
  const tab = (id: string, extra: Partial<SessionTab>) =>
    ({
      id,
      subagents: [],
      review: null,
      connectionStatus: "ready",
      ompState: {},
      pendingUiRequests: [],
      ...extra,
    }) as unknown as SessionTab;
  const agent = (status: string) => ({ id: "A", status }) as Subagent;
  const streaming = { isStreaming: true } as SessionTab["ompState"];

  it("lists plans, agents, and attempts with something going on, in tab order", () => {
    const live = liveOrchestrations([
      tab("plain chat", { ompState: streaming }),
      tab("agents", { subagents: [agent("running")] }),
      tab("finished, seen", { subagents: [agent("completed")] }),
      tab("finished, unseen", { subagents: [agent("completed")], unread: true }),
      tab("attempt", { group: "g", ompState: streaming }),
      tab("failed plan", { flow: { goal: "", steps: [], edges: [] }, connectionStatus: "error" }),
    ]);
    expect(live.map((t) => t.id)).toEqual(["agents", "finished, unseen", "attempt", "failed plan"]);
  });
});
