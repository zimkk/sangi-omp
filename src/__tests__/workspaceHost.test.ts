import { describe, expect, test } from "bun:test";
import { Checkpoints, needsHost, recoverTerminals, type Workspace } from "../lib/workspaceHost";
import type { SessionTab } from "../types/omp";
import { addShell, NO_TERMINALS, ptyIdOf } from "../lib/terminals";

const idle = {
  active: "lead", view: "chat", terminals: NO_TERMINALS, terminalOpen: false, prompts: [],
  tabs: [{ id: "lead", connectionStatus: "ready", ompState: {}, subagents: [],
    entries: [], pendingUiRequests: [], queuedPrompts: [] } as unknown as SessionTab],
} satisfies Workspace;

describe("workspace continuity", () => {
  test("keep pending and in-flight work even with the terminal hidden", () => {
    expect(needsHost(idle)).toBe(false);
    expect(needsHost({ ...idle, terminals: addShell(NO_TERMINALS, "dir", "sangi-term-a") })).toBe(true);
    expect(needsHost({ ...idle, prompts: [["lead", { text: "review" }]] })).toBe(true);
    for (const patch of [{ awaitingAgents: true }, { ompState: { isStreaming: true } },
      { connectionStatus: "connecting" }, { pendingUiRequests: [{}] }, { queuedPrompts: [{}] }]) {
      expect(needsHost({ ...idle, tabs: [{ ...idle.tabs[0], ...patch } as SessionTab] })).toBe(true);
    }
  });
  test("recover original PTYs by generation and never relaunch an exited shell", () => {
    const old = addShell(NO_TERMINALS, "dir", "sangi-term-a");
    const current = recoverTerminals(old, { "sangi-term-b.2": "other" });
    expect(current.shells.map(ptyIdOf)).toEqual(["sangi-term-a.0", "sangi-term-b.2"]);
    expect(current.shells.map(s => s.running)).toEqual([false, true]);
    expect(recoverTerminals(current, { "sangi-term-b.2": "other" })).toEqual(current);
    expect(old.shells[0].running).toBe(true);
  });
  test("a checkpoint has only the tabs that changed, and none is made for nothing", () => {
    const checkpoints = new Checkpoints();
    const other = { ...idle.tabs[0], id: "other", permissionMode: "yolo" } as SessionTab;
    const now = { ...idle, tabs: [idle.tabs[0], other] };
    const first = checkpoints.next(now, 4)!;
    expect(first.request.busy).toBe(false);
    expect(first.request.snapshot.cursor).toBe(4);
    expect(first.request.snapshot.tabs.map(t => typeof t)).toEqual(["object", "object"]);
    // Not confirmed yet, so it is all sent again
    expect(checkpoints.next(now, 4)?.request).toEqual(first.request);
    first.done();
    expect(checkpoints.next(now, 4)).toBeUndefined();

    // Logs and half-written messages are not kept
    const noise = { ...other, rpcLog: [{}], liveAgent: {} } as unknown as SessionTab;
    expect(checkpoints.next({ ...now, tabs: [idle.tabs[0], noise] }, 4)).toBeUndefined();
    expect(checkpoints.next(now, 5)?.request.snapshot.tabs).toEqual(["lead", "other"]);
    const asked = { ...other, permissionMode: "ask" } as SessionTab;
    const changed = checkpoints.next({ ...now, tabs: [idle.tabs[0], asked] }, 5)!;
    expect(changed.request.snapshot.tabs).toEqual(["lead", { ...asked, rpcLog: [], liveAgent: undefined }]);

    checkpoints.reset();
    expect(checkpoints.next(now, 4)?.request).toEqual(first.request);
  });
});
