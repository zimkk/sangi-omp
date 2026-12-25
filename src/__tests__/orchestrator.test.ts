import { describe, expect, it } from "bun:test";
import { applyLifecycle, applyProgress, endAll, summarize } from "../lib/subagents";
import {
  EMPTY_FOLDERS,
  addFolder,
  groupByFolder,
  moveSession,
  parseFolders,
  patchFolder,
  removeFolder,
} from "../lib/sessionFolders";

const progress = (id: string, extra: Record<string, unknown> = {}) => ({
  index: 0,
  agent: "task",
  agentSource: "user",
  task: "Look into the parser",
  progress: {
    id,
    status: "running",
    resolvedModel: "openai-codex/gpt-6.3-astra",
    currentTool: "grep",
    toolCount: 3,
    tokens: 1200,
    cost: 0.02,
    durationMs: 4000,
    recentTools: [],
    recentOutput: ["Reading files"],
    ...extra,
  },
});

describe("subagents", () => {
  it("follows an agent from start to finish", () => {
    let list = applyLifecycle([], { id: "Beta", agent: "task", description: "Beta", status: "started" }, 1);
    expect(list[0].status).toBe("running");
    list = applyProgress(list, progress("Beta"), 2);
    expect(list.length).toBe(1);
    expect(list[0].model).toBe("openai-codex/gpt-6.3-astra");
    expect(list[0].activity).toBe("grep");
    expect(list[0].assignment).toBe("Look into the parser");
    expect(summarize(list)).toEqual({ running: 1, failed: 0, tokens: 1200, cost: 0.02 });
    list = applyLifecycle(list, { id: "Beta", agent: "task", status: "completed" }, 9);
    expect(list[0].status).toBe("completed");
    expect(list[0].endedAt).toBe(9);
    expect(list[0].tokens).toBe(1200);
  });

  it("ignores late progress of a finished agent", () => {
    let list = applyLifecycle([], { id: "A", status: "started" }, 1);
    list = applyLifecycle(list, { id: "A", status: "failed" }, 2);
    list = applyProgress(list, progress("A"), 3);
    expect(list[0].status).toBe("failed");
    expect(summarize(list).failed).toBe(1);
  });

  it("starts over when an agent runs again", () => {
    let list = applyProgress([], progress("A"), 1);
    list = applyLifecycle(list, { id: "A", status: "completed" }, 2);
    list = applyLifecycle(list, { id: "A", status: "started" }, 3);
    expect(list.length).toBe(1);
    expect(list[0].status).toBe("running");
    expect(list[0].tokens).toBe(0);
    expect(list[0].endedAt).toBe(undefined);
  });

  it("stops running agents when omp goes away and skips malformed events", () => {
    const list = applyProgress([], progress("A"), 1);
    expect(endAll(list, 5)[0].status).toBe("aborted");
    expect(applyLifecycle(list, {}, 1)).toBe(list);
    expect(applyProgress(list, {}, 1)).toBe(list);
  });
});

describe("session folders", () => {
  const sessions = [{ path: "1" }, { path: "2" }, { path: "3" }];

  it("groups, moves, and releases sessions", () => {
    let s = addFolder(addFolder(EMPTY_FOLDERS, "f1", "Work"), "f2", " ");
    expect(s.folders[1].name).toBe("New folder");
    s = moveSession(moveSession(s, "1", "f1"), "2", "f2");
    s = moveSession(s, "2", "f1");
    const g = groupByFolder(s, sessions);
    expect(g.folders.map((f) => f.sessions.map((x) => x.path))).toEqual([["1", "2"], []]);
    expect(g.loose).toEqual([{ path: "3" }]);
    s = moveSession(s, "1", null);
    expect(groupByFolder(removeFolder(s, "f1"), sessions).loose.length).toBe(3);
  });

  it("restores saved folders and drops broken data", () => {
    const s = patchFolder(moveSession(addFolder(EMPTY_FOLDERS, "f", "A"), "1", "f"), "f", {
      collapsed: true,
    });
    expect(parseFolders(JSON.stringify(s))).toEqual(s);
    expect(parseFolders("nope")).toEqual(EMPTY_FOLDERS);
    expect(parseFolders('{"folders":[{"id":1}],"assigned":{"1":"gone"}}')).toEqual(EMPTY_FOLDERS);
  });
});
