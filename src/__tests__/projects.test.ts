import { describe, expect, it } from "bun:test";
import { parseProjects, patchProject, projectFolder, projectKey, sessionProjects } from "../lib/projects";
import { sessionOverlay } from "../lib/team";
import type { SavedSessionSummary } from "../types/omp";

describe("projects", () => {
  it("treats one Windows folder as one project", () => {
    expect(projectKey("E:\\Work\\App\\")).toBe(projectKey("e:/work/app"));
    expect(projectKey("/work/App")).toBe("/work/App");
    expect(projectKey("/")).toBe("/");
  });

  it("keeps settings per project", () => {
    let all = patchProject({}, "E:\\App", { memory: true });
    all = patchProject(all, "e:/app", { worktree: true });
    all = patchProject(all, "e:/other", { memory: false });
    expect(all).toEqual({
      "e:/app": { memory: true, worktree: true },
      "e:/other": { memory: false },
    });
  });

  it("survives damaged storage", () => {
    for (const raw of [null, "", "[1]", "nope", '"x"', "null"]) expect(parseProjects(raw)).toEqual({});
    expect(parseProjects('{"/a":{"memory":true},"/b":3}')).toEqual({ "/a": { memory: true } });
  });

  it("counts a worktree as its project", () => {
    expect(projectFolder("C:\\work\\app-wt-sangi-fix-login-my2f")).toBe("C:\\work\\app");
    expect(projectFolder("/work/app-wt-sangi-x/")).toBe("/work/app");
    expect(projectFolder("/work/app-wt-sangi-x/src")).toBe("/work/app-wt-sangi-x/src");
    expect(projectFolder("/work/app-wt-mine")).toBe("/work/app-wt-mine");
  });

  it("lists the folders of saved sessions once, latest first", () => {
    const at = (cwd: string | null, updatedAt: number) => ({ cwd, updatedAt }) as SavedSessionSummary;
    expect(sessionProjects([at("C:\\a", 1), at("C:\\b", 3), at("c:/A", 2), at(null, 9)])).toEqual([
      "C:\\b",
      "c:/A",
    ]);
  });
});

describe("project memory", () => {
  it("is off unless asked for", () => {
    expect(sessionOverlay({})).toBeUndefined();
  });

  it("uses omp's own project memory without summarising old sessions", () => {
    expect(JSON.parse(sessionOverlay({ memory: true }) ?? "")).toEqual({
      memory: { backend: "local" },
      memories: { maxRolloutsPerStartup: 0 },
      autolearn: { enabled: true },
    });
  });

  it("goes along with a team", () => {
    const both = JSON.parse(sessionOverlay({ models: ["a/b"], maxAgents: 2, memory: true }) ?? "");
    expect(both.task).toEqual({ perCallModel: "on", maxRecursionDepth: 1, eager: "preferred", maxConcurrency: 2 });
    expect(both.memory).toEqual({ backend: "local" });
  });
});
