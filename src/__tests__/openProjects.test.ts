import { describe, expect, it } from "bun:test";
import { groupOpenTabs } from "../lib/openProjects";
import type { SessionTab } from "../types/omp";

describe("project filter for board and flow", () => {
  it("keeps independent paths apart and respects worktree roots", () => {
    const tabs = [
      { cwd: "D:/apps/editor" },
      { cwd: "D:/apps/EDITOR-wt-sangi-fix" },
      { cwd: "D:/experiments/editor" },
      { cwd: "C:/scratch", projectRoot: "D:/apps/editor" },
    ] as SessionTab[];
    expect(groupOpenTabs(tabs)).toEqual([
      { path: tabs[0].cwd, sessions: [tabs[0], tabs[1], tabs[3]] },
      { path: tabs[2].cwd, sessions: [tabs[2]] },
    ]);
  });
});
