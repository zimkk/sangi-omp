import { describe, expect, test } from "bun:test";
import { needsHost, recoverTerminals, type Workspace } from "../lib/workspaceHost";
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
});
