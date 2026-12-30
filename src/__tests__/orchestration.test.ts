import { describe, expect, it } from "bun:test";
import {
  attemptBranch,
  changedFiles,
  findOverlaps,
  sessionStage,
  splitDiff,
  isBusy,
  samePath,
  stageAlert,
  stageToLeave,
  unsavedFiles,
} from "../lib/orchestration";
import { mergeAppSettings } from "../lib/brandThemes";
import { applyLifecycle } from "../lib/subagents";
import { sessionOverlay } from "../lib/team";
import type { ChatEntry, SessionTab, ToolCallItem, WorktreeReview } from "../types/omp";

const tab = (id: string, extra: Partial<SessionTab> = {}) =>
  ({
    id,
    title: id,
    cwd: "E:\\code\\app",
    extraDirs: [],
    subagents: [],
    review: null,
    connectionStatus: "ready",
    connectionError: null,
    ompState: {},
    entries: [],
    pendingUiRequests: [],
    ...extra,
  }) as unknown as SessionTab;

const calls = (...items: Array<Partial<ToolCallItem>>): ChatEntry[] => [
  {
    id: "e",
    kind: "assistant",
    text: "",
    thinking: "",
    isStreaming: false,
    timestamp: 1,
    toolCalls: items.map((item, i) => ({
      id: String(i),
      toolName: "write",
      args: {},
      status: "success",
      output: "",
      startedAt: 1,
      ...item,
    })),
  },
];

const review = (...paths: string[]): WorktreeReview => ({
  path: "E:/code/app-wt",
  branch: "sangi/x",
  mainPath: "E:/code/app",
  mainBranch: "main",
  files: paths.map((path) => ({
    path,
    status: "modified",
    staged: false,
    unstaged: false,
    additions: 1,
    deletions: 0,
  })),
});

describe("session stages", () => {
  const running = [{ id: "a", status: "running" }] as SessionTab["subagents"];
  it("puts a question before everything else", () => {
    const asked = { pendingUiRequests: [{ id: "1", method: "select", raw: {} }] };
    expect(sessionStage(tab("t", { ...asked, ompState: { isStreaming: true } }))).toBe("needs_you");
    expect(sessionStage(tab("t", { connectionStatus: "error" }))).toBe("needs_you");
  });
  it("counts a session as working while its agents are", () => {
    expect(sessionStage(tab("t", { subagents: running }))).toBe("working");
    expect(sessionStage(tab("t", { ompState: { isStreaming: true }, unread: true }))).toBe("working");
  });
  it("asks for review when there is something to look at", () => {
    expect(sessionStage(tab("t"))).toBe("idle");
    expect(sessionStage(tab("t", { unread: true }))).toBe("review");
    expect(sessionStage(tab("t", { review: review("a.ts") }))).toBe("review");
    expect(sessionStage(tab("t", { review: review() }))).toBe("idle");
  });
  it("alerts on questions and finished work only", () => {
    expect(stageAlert("working", "review")).toBe("Finished");
    expect(stageAlert("working", "idle")).toBe("Finished");
    expect(stageAlert("working", "needs_you")).toBe("Needs your answer");
    expect(stageAlert("working", "needs_you", true)).toBe("Stopped with an error");
    expect(stageAlert("needs_you", "working")).toBeNull();
    expect(stageAlert("review", "idle")).toBeNull();
    expect(stageAlert(undefined, "needs_you")).toBeNull();
    expect(stageAlert("working", "working")).toBeNull();
  });
  it("does not take the end of a start for finished work", () => {
    const starting = tab("t", { connectionStatus: "connecting" });
    expect(stageAlert(stageToLeave(starting), "idle")).toBeNull();
    expect(stageAlert(stageToLeave(starting), "needs_you", true)).toBe("Stopped with an error");
    const asking = { ...starting, pendingUiRequests: [{}] } as unknown as SessionTab;
    expect(stageAlert(stageToLeave(asking), sessionStage(asking))).toBeNull();
    expect(stageToLeave(tab("t", { ompState: { isStreaming: true } }))).toBe("working");
  });
});

describe("a tab that is asked for another session", () => {
  it("is kept while something in it goes on", () => {
    expect(isBusy(tab("a"))).toBe(false);
    expect(isBusy(tab("a", { awaitingAgents: true }))).toBe(true);
    expect(isBusy(tab("a", { ompState: { isStreaming: true } }))).toBe(true);
    expect(isBusy(tab("a", { subagents: applyLifecycle([], { id: "Qa", status: "started" }) }))).toBe(true);
  });
  it("recognises the session it already shows", () => {
    expect(samePath("C:\\s\\A.jsonl", "c:/s/a.jsonl")).toBe(true);
    expect(samePath("/s/A.jsonl", "/s/a.jsonl")).toBe(false);
  });
});

describe("file overlaps", () => {
  it("reads changed files from every kind of edit, not from reads or failures", () => {
    const entries = calls(
      { args: { path: "src\\a.ts" } },
      { toolName: "edit", args: { input: "@@:open src/b.ts\nx\n@@:open ./src/c.ts\ny" } },
      { toolName: "read", args: { path: "src/no.ts" } },
      { args: { path: "src/failed.ts" }, status: "error" }
    );
    expect(changedFiles(tab("t", { entries }))).toEqual([
      "E:/code/app/src/a.ts",
      "E:/code/app/src/b.ts",
      "E:/code/app/src/c.ts",
    ]);
  });
  it("finds the same file across a worktree and the main folder", () => {
    const one = tab("one", { review: review("src/a.ts", "src/only.ts"), cwd: "E:/code/app-wt" });
    const two = tab("two", { entries: calls({ args: { path: "e:/code/app/SRC/a.ts" } }) });
    const found = findOverlaps([one, two, tab("three")]);
    expect(found.length).toBe(1);
    expect(found[0].tabIds).toEqual(["one", "two"]);
  });
  it("does not warn about attempts at the same task, but does about others", () => {
    const one = tab("one", { review: review("a.ts"), group: "g" });
    const two = tab("two", { review: review("a.ts"), group: "g" });
    expect(findOverlaps([one, two])).toEqual([]);
    expect(findOverlaps([one, two, tab("x", { review: review("a.ts") })])[0].tabIds.length).toBe(3);
  });
});

describe("attempts and limits", () => {
  it("makes branch names git accepts", () => {
    expect(attemptBranch("Fix: the parser's *bug*!", "openai-codex/gpt-6.3-astra", 36)).toBe(
      "sangi/fix-the-parser-s-bug-gpt-6-3-astra-10"
    );
    expect(attemptBranch("修复", "", 36)).toBe("sangi/task-10");
  });
  it("splits a diff by file, deleted and spaced names included", () => {
    const parts = splitDiff(
      "diff --git a/a b.txt b/a b.txt\n--- a/a b.txt\n+++ b/a b.txt\n@@ -1 +1 @@\n-x\n+diff --git y\n" +
        "diff --git a/old.ts b/old.ts\ndeleted file mode 100644\n--- a/old.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n" +
        "diff --git a/i.png b/i.png\nBinary files differ\n" +
        'diff --git "a/a \\"b\\".ts" "b/a \\"b\\".ts"\n--- "a/a \\"b\\".ts"\n+++ "b/a \\"b\\".ts"\n@@ -1 +1 @@\n-x\n+y\n'
    );
    expect(parts.map((p) => p.path)).toEqual(["a b.txt", "old.ts", "i.png", 'a "b".ts']);
    expect(splitDiff("")).toEqual([]);
  });
  it("passes the agent limit to omp with or without a team", () => {
    expect(sessionOverlay({ maxAgents: 0 })).toBeUndefined();
    expect(JSON.parse(sessionOverlay({ maxAgents: 3 })!)).toEqual({ task: { maxConcurrency: 3 } });
  });
  it("keeps saved limits in range", () => {
    expect(mergeAppSettings({ maxCost: -2, maxAgents: 99.4 })).toMatchObject({ maxCost: 0, maxAgents: 32 });
    expect(mergeAppSettings({}).notifications).toBe(true);
  });
});

it("says in plain words which files keep a merge from starting", () => {
  const said = unsavedFiles(
    "error: Your local changes to the following files would be overwritten by merge:\n\ta b.txt\n\tc.txt\nPlease commit your changes or stash them before you merge.\nAborting"
  );
  expect(said).toContain("changes to a b.txt, c.txt that are not committed");
  expect(unsavedFiles("fatal: not a git repository")).toBeNull();
});
