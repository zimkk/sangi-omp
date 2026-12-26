import { describe, expect, test } from "bun:test";
import { clock, clockRun, entryActivity, sessionActivity } from "../lib/activity";
import { inSangi } from "../lib/format";
import { updateSummary } from "../lib/updates";
import type { ChatEntry, SessionTab } from "../types/omp";

const reply = (over: object) =>
  ({ id: "a", kind: "assistant", text: "", thinking: "", toolCalls: [], isStreaming: true, timestamp: 0, ...over }) as ChatEntry;
const tool = (toolName: string, status: string) => ({ id: toolName, toolName, status, args: {}, startedAt: 0 });
const tab = (over: object) =>
  ({ ompState: { isStreaming: true }, pendingUiRequests: [], entries: [], subagents: [], ...over }) as unknown as SessionTab;

describe("entryActivity", () => {
  test("says what the last step is", () => {
    expect(entryActivity([])).toBe("Thinking");
    expect(entryActivity([reply({ thinking: "hm" })])).toBe("Thinking");
    expect(entryActivity([reply({ text: "Hello" })])).toBe("Writing");
    expect(entryActivity([reply({ text: "Hello", toolCalls: [tool("bash", "running")] })])).toBe("Running a command");
    expect(entryActivity([reply({ toolCalls: [tool("browser_act", "running")] })])).toBe("Using the browser");
    expect(entryActivity([reply({ toolCalls: [tool("something_new", "running")] })])).toBe("Working");
    // Between a finished tool and the next step
    expect(entryActivity([reply({ text: "Hi", isStreaming: false, toolCalls: [tool("bash", "done")] })])).toBe("Thinking");
  });
});

describe("sessionActivity", () => {
  test("is silent when idle or when the user is the one to act", () => {
    expect(sessionActivity(tab({ ompState: { isStreaming: false } }))).toBeNull();
    expect(sessionActivity(tab({ pendingUiRequests: [{}] }))).toBeNull();
  });
  test("counts the agents it waits for", () => {
    const waiting = { ompState: { isStreaming: false }, awaitingAgents: true };
    const agent = { status: "running" };
    expect(sessionActivity(tab({ ...waiting, subagents: [agent] }))).toBe("Waiting for an agent");
    expect(sessionActivity(tab({ ...waiting, subagents: [agent, agent, { status: "completed" }] }))).toBe("Waiting for 2 agents");
  });
});

describe("clockRun", () => {
  test("starts with the run, survives its steps and keeps how long it took", () => {
    const idle = tab({ ompState: { isStreaming: false } });
    const started = clockRun(idle, tab({}), 1000);
    expect(started.workingSince).toBe(1000);
    // Waiting for agents is the same run
    const waiting = { ...started, awaitingAgents: true, ompState: { isStreaming: false } } as SessionTab;
    expect(clockRun(started, waiting, 5000).workingSince).toBe(1000);
    const over = clockRun(waiting, { ...waiting, awaitingAgents: false }, 9000);
    expect(over.workingSince).toBeUndefined();
    expect(over.workedFor).toBe(8000);
  });
  test("does not call a run that broke off finished", () => {
    const started = clockRun(tab({ ompState: { isStreaming: false } }), tab({}), 1000);
    const gone = { ...started, ompState: { isStreaming: false }, connectionStatus: "error" } as SessionTab;
    expect(clockRun(started, gone, 9000).workedFor).toBeUndefined();
  });
  test("clock", () => {
    expect([999, 59_999, 61_000, 3_720_000].map(clock)).toEqual(["0s", "59s", "1m 1s", "1h 2m"]);
  });
});

describe("updateSummary", () => {
  const part = { current: "1.0.0", available: null, phase: "idle" as const, message: null, error: null };
  test("is one Sangi update, whichever part is behind", () => {
    expect(updateSummary(part, part).available).toBe(false);
    const engine = updateSummary(part, { ...part, available: "2.0.0" });
    expect(engine.available).toBe(true);
    expect(engine.detail).not.toContain("2.0.0");
    expect(updateSummary({ ...part, available: "1.1.0" }, part).detail).toContain("1.1.0");
  });
  test("shows the part that is busy", () => {
    const s = updateSummary({ ...part, message: "old" }, { ...part, phase: "updating", message: "Downloading" });
    expect([s.phase, s.message]).toEqual(["updating", "Downloading"]);
  });
});

describe("inSangi", () => {
  test("renames the engine in prose and leaves paths and commands alone", () => {
    expect(inSangi("Plan and compare OMP-native scans in omp")).toBe("Plan and compare Sangi-native scans in Sangi");
    expect(inSangi("Oh My Pi (omp) help")).toBe("Sangi help");
    expect(inSangi("Edit ~/.omp/agent or run omp login")).toBe("Edit ~/.omp/agent or run omp login");
    expect(inSangi("Compose a prompt")).toBe("Compose a prompt");
  });
});
