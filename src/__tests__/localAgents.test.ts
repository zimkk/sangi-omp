import { describe, expect, it } from "bun:test";
import {
  LocalAgents,
  LocalChat,
  agentTitle,
  approvalRequest,
  localId,
  parseReport,
  reportPrompt,
  type LocalAsk,
  type LocalEnd,
  type LocalPlace,
  type LocalStartOptions,
} from "../lib/localAgents";
import { plainCommand, type Raw } from "../lib/localPrograms";
import { agentModels, antigravityStatus, localJob, localTools, type LocalProgram } from "../lib/localTools";
import { autoApprovalValue } from "../lib/ompProtocol";
import { agentEntries, agentLine, transcriptMessages } from "../lib/subagents";
import { TEAM_PRESETS, introduce, teamFiles } from "../lib/team";
import type { ModelInfo, Subagent, TeamMember } from "../types/omp";

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

const member = (id: string, name: string, model: string, more: Partial<TeamMember> = {}): TeamMember => ({
  id,
  name,
  role: "",
  model,
  thinking: "",
  readOnly: false,
  instructions: "",
  ...more,
});

/** The native side and the page, as far as the agents can tell. */
function setup(place: Partial<LocalPlace> = {}) {
  const started: LocalStartOptions[] = [];
  const sent: Array<{ runId: string; message: Raw }> = [];
  const stopped: string[] = [];
  const asks: LocalAsk[] = [];
  const gone: string[] = [];
  const ends: Array<{ agent: Subagent; end: LocalEnd }> = [];
  const saved = new Map<string, Raw[]>();
  const shown = new Map<string, Subagent>();
  const where: LocalPlace = { cwd: "/p", extraDirs: [], mode: "auto_edits", limit: 6, ...place };
  const agents = new LocalAgents(
    {
      start: async (options) => void started.push(options),
      send: async (runId, message) => void sent.push({ runId, message }),
      stop: async (runId) => void stopped.push(runId),
    },
    {
      changed: (_, agent) => void shown.set(agent.id, agent),
      wrote: () => {},
      ask: (_, ask) => void asks.push(ask),
      askGone: (_, id) => void gone.push(id),
      ended: (_, agent, end) => void ends.push({ agent, end }),
      save: (_, id, records) => void saved.set(id, records),
    },
    () => where,
    0
  );
  const last = () => sent[sent.length - 1];
  const say = (message: Raw, runId = started[started.length - 1].runId) =>
    agents.receive({ runId, message });
  /** Answers the last request of a method. */
  const reply = async (method: string, result: Raw) => {
    const call = [...sent].reverse().find((s) => s.message.method === method);
    if (!call) throw new Error(`${method} was not called`);
    say({ id: call.message.id, result }, call.runId);
    await tick();
  };
  const calls = (method: string) => sent.filter((s) => s.message.method === method).map((s) => s.message);
  return { agents, started, sent, stopped, asks, gone, ends, saved, shown, where, last, say, reply, calls };
}

type Setup = ReturnType<typeof setup>;

const job = (id: string, kind: "agy" | "codex" | "claude", more = {}) => ({
  id,
  kind,
  model: { agy: "antigravity-cli/gemini-4-neon", codex: "openai-codex/gpt-6-luna", claude: "anthropic/claude-haiku-5-5" }[kind],
  readOnly: false,
  task: "Look at the file.",
  ...more,
});

const AGY_OPTIONS = [
  { id: "model", options: [{ value: "gemini-4-neon" }] },
  { id: "thought_level", options: [{ value: "low" }, { value: "high" }] },
  { id: "mode", options: [{ value: "default" }, { value: "accept-edits" }, { value: "plan" }] },
];

async function openAgy(t: Setup) {
  await tick();
  await t.reply("initialize", {});
  const resumed = t.calls("session/load").length > 0 && t.started.at(-1)?.resume;
  await t.reply(resumed ? "session/load" : "session/new", { sessionId: "S1", configOptions: AGY_OPTIONS });
  while (t.last().message.method === "session/set_config_option") {
    await t.reply("session/set_config_option", { configOptions: AGY_OPTIONS });
  }
}

const update = (t: Setup, u: Raw) => t.say({ method: "session/update", params: { sessionId: "S1", update: u } });
const agySays = (t: Setup, text: string) =>
  update(t, { sessionUpdate: "agent_message_chunk", content: { type: "text", text } });

describe("an agent in Antigravity's program", () => {
  it("gets its model, effort, mode and task, and its answer is reported", async () => {
    const t = setup();
    t.agents.start("tab", job("Eye-cli", "agy", { effort: "low", intro: "You are Eye." }));
    await openAgy(t);
    expect(t.calls("session/set_config_option").map((c) => (c.params as Raw).value)).toEqual([
      "gemini-4-neon",
      "low",
      "accept-edits",
    ]);
    const prompt = (t.calls("session/prompt")[0].params as { prompt: Array<{ text: string }> }).prompt[0].text;
    expect(prompt).toBe("You are Eye.\n\n# Your task\n\nLook at the file.");

    agySays(t, "I will ");
    agySays(t, "look.");
    update(t, { sessionUpdate: "tool_call", toolCallId: "1", kind: "read", status: "pending", rawInput: { Path: "/C:/p/a.mp4" } });
    update(t, { sessionUpdate: "tool_call_update", toolCallId: "1", kind: "read", status: "completed", rawInput: { Path: "/C:/p/a.mp4" }, rawOutput: "seen" });
    agySays(t, "All good.");
    await t.reply("session/prompt", { stopReason: "end_turn", usage: { inputTokens: 10, outputTokens: 4, thoughtTokens: 1, totalTokens: 15 } });

    expect(t.ends.length).toBe(1);
    const { agent, end } = t.ends[0];
    expect(end.report).toBe("All good.");
    expect(agent).toMatchObject({ status: "completed", tokens: 15, toolCount: 1, local: { sessionId: "S1" } });

    // Its chat reads like that of one of omp's agents, also from the saved file
    const entries = agentEntries(transcriptMessages(t.saved.get("Eye-cli")!), null, false);
    expect(entries.map((e) => e.kind)).toEqual(["user", "assistant", "assistant"]);
    expect(entries[0]).toMatchObject({ text: "Look at the file." });
    expect(entries[1]).toMatchObject({
      text: "I will look.",
      toolCalls: [{ toolName: "read", args: { path: "C:/p/a.mp4" }, status: "success", output: "seen" }],
    });
    expect(entries[2]).toMatchObject({ text: "All good." });
  });

  it("may not write when it is read-only or the session is in plan mode", async () => {
    for (const [mode, readOnly] of [["yolo", true], ["plan", false]] as const) {
      const t = setup({ mode });
      t.agents.start("tab", job("Eye-cli", "agy", { readOnly }));
      await openAgy(t);
      expect((t.calls("session/set_config_option").at(-1)!.params as Raw).value).toBe("plan");
    }
  });

  it("takes a message while it works and ends once, after its last turn", async () => {
    const t = setup();
    t.agents.start("tab", job("Eye-cli", "agy"));
    await openAgy(t);
    await t.agents.message("tab", t.shown.get("Eye-cli")!, "Also the sound.", "user");
    const [first, second] = t.calls("session/prompt");
    t.say({ id: first.id, result: { stopReason: "end_turn" } });
    await tick();
    expect(t.ends.length).toBe(0);
    agySays(t, "Both done.");
    t.say({ id: second.id, result: { stopReason: "end_turn", usage: { totalTokens: 3, inputTokens: 3 } } });
    await tick();
    expect(t.ends.map((e) => e.end.report)).toEqual(["Both done."]);
  });

  it("asks before a command and passes the answer on", async () => {
    const t = setup();
    t.agents.start("tab", job("Eye-cli", "agy"));
    await openAgy(t);
    t.say({
      id: 77,
      method: "session/request_permission",
      params: {
        toolCall: { toolCallId: "9", kind: "execute", title: "npm test", rawInput: { CommandLine: "npm test" } },
        options: [{ optionId: "allow", kind: "allow_once" }, { optionId: "deny", kind: "reject_once" }],
      },
    });
    expect(t.asks[0]).toMatchObject({ agentId: "Eye-cli", kind: "command", detail: "npm test" });
    expect(t.agents.answer(t.asks[0].id, false)).toBe(true);
    expect(t.last().message).toMatchObject({ id: 77, result: { outcome: { outcome: "selected", optionId: "deny" } } });
    // Twice does nothing
    expect(t.agents.answer(t.asks[0].id, true)).toBe(false);

    const toolCall = {
      toolCallId: "10",
      kind: "edit",
      title: "Edit",
      rawInput: { Path: "/C:/p/a.txt" },
      locations: [{ path: "C:\\p\\a.txt" }],
    };
    t.say({ id: 78, method: "session/request_permission", params: { toolCall, options: [] } });
    expect(t.asks[1]).toMatchObject({ kind: "edit", paths: ["C:/p/a.txt"] });
  });

  it("does not get its task when it is stopped while it starts", async () => {
    const t = setup();
    t.agents.start("tab", job("Eye-cli", "agy"));
    await tick();
    await t.reply("initialize", {});
    t.agents.stop("tab", "Eye-cli");
    expect(t.ends[0].agent).toMatchObject({ status: "aborted", local: { kind: "agy" } });
    expect(t.stopped).toEqual(["tab/Eye-cli/1"]);
    await t.reply("session/new", { sessionId: "S1", configOptions: AGY_OPTIONS });
    expect(t.calls("session/prompt").length).toBe(0);
    // It can still be told to go on, with the task it never got
    await t.agents.message("tab", t.ends[0].agent, "Do it after all.", "user");
    await openAgy(t);
    expect(JSON.stringify(t.calls("session/prompt")[0])).toContain("Look at the file.\\n\\nDo it after all.");
  });

  it("takes a message that is sent while it is being stopped as the next task", async () => {
    const t = setup();
    t.agents.start("tab", job("Eye-cli", "agy"));
    await openAgy(t);
    t.agents.stop("tab", "Eye-cli", true);
    const told = t.agents.message("tab", t.shown.get("Eye-cli")!, "Look at the other file.", "lead");
    await t.reply("session/prompt", { stopReason: "cancelled" });
    await told;
    expect(t.ends[0]).toMatchObject({ agent: { status: "aborted" }, end: { quiet: true } });
    await openAgy(t);
    expect(t.started.length).toBe(2);
    expect(t.calls("session/prompt").length).toBe(2);
    agySays(t, "Seen.");
    await t.reply("session/prompt", { stopReason: "end_turn" });
    expect(t.ends[1]).toMatchObject({ agent: { status: "completed" }, end: { report: "Seen.", quiet: false } });
  });

  it("starts again with fewer rights when the session gets a stricter mode", async () => {
    const t = setup({ mode: "yolo" });
    t.agents.start("tab", job("Eye-cli", "agy"));
    t.agents.start("tab", job("Look-cli", "agy", { readOnly: true }));
    await tick();
    const [eye, look] = t.started.map((s) => s.runId);
    expect(eye).toBe("tab/Eye-cli/1");
    for (const runId of [eye, look]) {
      const answer = async (method: string, result: Raw) => {
        const call = [...t.sent].reverse().find((s) => s.runId === runId && s.message.method === method)!;
        t.say({ id: call.message.id, result }, runId);
        await tick();
      };
      await answer("initialize", {});
      await answer("session/new", { sessionId: runId, configOptions: AGY_OPTIONS });
      for (let i = 0; i < 2; i++) await answer("session/set_config_option", { configOptions: AGY_OPTIONS });
    }
    await t.agents.restrict("tab", "yolo");
    expect(t.calls("session/cancel").length).toBe(0);
    t.where.mode = "plan";
    const changed = t.agents.restrict("tab", "plan");
    // The one that may only read keeps going
    expect(t.calls("session/cancel").map((c) => (c.params as Raw).sessionId)).toEqual([eye]);
    const prompt = t.sent.find((s) => s.runId === eye && s.message.method === "session/prompt")!;
    t.say({ id: prompt.message.id, result: { stopReason: "cancelled" } }, eye);
    await changed;
    await tick();
    expect(t.ends.map((e) => e.end.quiet)).toEqual([true]);
    expect(t.started[2]).toMatchObject({ runId: "tab/Eye-cli/3", resume: eye });
    await openAgy(t);
    const modes = t.sent.filter((s) => s.runId === "tab/Eye-cli/3" && (s.message.params as Raw).configId === "mode");
    expect(modes.map((s) => (s.message.params as Raw).value)).toEqual(["plan"]);
    agySays(t, "It needs a change.");
    await t.reply("session/prompt", { stopReason: "end_turn" });
    expect(t.ends[1]).toMatchObject({ end: { quiet: false, from: "lead", prompt: "Look at the file." } });
  });

  it("is asked once for its report when it ends without one", async () => {
    const t = setup();
    t.agents.start("tab", job("Eye-cli", "agy"));
    await openAgy(t);
    agySays(t, "Let me look.");
    update(t, { sessionUpdate: "tool_call", toolCallId: "1", kind: "execute", status: "failed", rawOutput: "denied" });
    await t.reply("session/prompt", { stopReason: "end_turn" });
    expect(t.ends.length).toBe(0);
    expect(t.calls("session/prompt").length).toBe(2);
    await t.reply("session/prompt", { stopReason: "end_turn" });
    expect(t.ends[0]).toMatchObject({ agent: { status: "completed" }, end: { report: "Let me look." } });
  });

  it("fails when the program reports a failure as its answer, or does not have the model", async () => {
    const t = setup();
    t.agents.start("tab", job("Eye-cli", "agy"));
    await openAgy(t);
    agySays(t, "⚠ quota used up");
    await t.reply("session/prompt", { stopReason: "end_turn" });
    expect(t.ends[0].agent).toMatchObject({ status: "failed", error: "quota used up" });

    // It is asked again, as its list can be incomplete for a moment
    const begin = async (model: string) => {
      const other = setup();
      other.agents.start("tab", job("Eye-cli", "agy", { model: `antigravity-cli/${model}` }));
      await tick();
      await other.reply("initialize", {});
      await other.reply("session/new", { sessionId: "S0", configOptions: AGY_OPTIONS });
      expect(other.ends.length).toBe(0);
      return other;
    };
    const [never, late] = await Promise.all([begin("nope"), begin("late")]);
    await tick(1600);
    await never.reply("session/new", { sessionId: "S1", configOptions: AGY_OPTIONS });
    const now = [{ id: "model", options: [{ value: "late" }] }, ...AGY_OPTIONS.slice(1)];
    await late.reply("session/new", { sessionId: "S1", configOptions: now });
    expect(late.calls("session/set_config_option")[0].params).toMatchObject({ sessionId: "S1", value: "late" });
    await tick(1600);
    await never.reply("session/new", { sessionId: "S2", configOptions: AGY_OPTIONS });
    expect(never.ends[0].agent.error).toBe("agy does not offer the model nope. It has: gemini-4-neon.");
  });

  it("goes on with its conversation when it has finished, without the old one twice", async () => {
    const t = setup();
    t.agents.start("tab", job("Eye-cli", "agy"));
    await openAgy(t);
    agySays(t, "One.");
    await t.reply("session/prompt", { stopReason: "end_turn", usage: { totalTokens: 5, inputTokens: 5 } });
    await t.agents.message("tab", t.ends[0].agent, "And two?", "user");
    await tick();
    expect(t.started[1].resume).toBe("S1");
    await t.reply("initialize", {});
    agySays(t, "One."); // replayed while it loads
    await t.reply("session/load", { configOptions: AGY_OPTIONS });
    while (t.last().message.method === "session/set_config_option") {
      await t.reply("session/set_config_option", { configOptions: AGY_OPTIONS });
    }
    agySays(t, "Two.");
    await t.reply("session/prompt", { stopReason: "end_turn", usage: { totalTokens: 2, inputTokens: 2 } });
    expect(t.ends[1]).toMatchObject({
      agent: { status: "completed", tokens: 2, earlier: { tokens: 5 } },
      end: { report: "Two.", from: "user", prompt: "And two?" },
    });
    const texts = agentEntries(transcriptMessages(t.saved.get("Eye-cli")!), null, false).map((e) => "text" in e && e.text);
    expect(texts).toEqual(["Look at the file.", "One.", "And two?", "Two."]);
  });
});

describe("an agent in Codex", () => {
  const open = async (t: Setup) => {
    await tick();
    await t.reply("initialize", {});
    await t.reply("thread/start", { thread: { id: "T1" } });
    await t.reply("turn/start", { turn: { id: "U1" } });
  };

  it("runs commands, reports, and ignores threads of its own helpers", async () => {
    const t = setup({ extraDirs: ["/more"] });
    t.agents.start("tab", job("QA-cli", "codex", { effort: "medium" }));
    await open(t);
    expect(t.calls("thread/start")[0].params).toMatchObject({
      model: "gpt-6-luna",
      sandbox: "workspace-write",
      approvalPolicy: "on-request",
      approvalsReviewer: "user",
      config: { sandbox_workspace_write: { writable_roots: ["/more"] } },
    });
    expect(t.calls("turn/start")[0].params).toMatchObject({ threadId: "T1", effort: "medium" });
    const note = (method: string, params: Raw) => t.say({ method, params: { threadId: "T1", ...params } });
    note("item/agentMessage/delta", { itemId: "a", delta: "Testing." });
    note("item/completed", { item: { type: "agentMessage", id: "a", text: "Testing." } });
    const run = { type: "commandExecution", id: "c", command: "bun test" };
    note("item/started", { item: run });
    t.say({ method: "item/started", params: { threadId: "T2", item: { ...run, id: "x" } } });
    note("item/completed", { item: { ...run, status: "failed", aggregatedOutput: "1 fail" } });
    note("item/completed", { item: { type: "agentMessage", id: "b", text: "FAIL" } });
    note("thread/tokenUsage/updated", { tokenUsage: { total: { inputTokens: 30, cachedInputTokens: 20, outputTokens: 5 } } });
    note("turn/completed", { turn: { status: "completed" } });
    expect(t.ends[0]).toMatchObject({ agent: { status: "completed", tokens: 15, toolCount: 1 }, end: { report: "FAIL" } });
    const entries = agentEntries(transcriptMessages(t.saved.get("QA-cli")!), null, false);
    expect(entries[1]).toMatchObject({
      text: "Testing.\n\n",
      toolCalls: [{ toolName: "bash", args: { command: "bun test" }, status: "error", output: "1 fail" }],
    });
  });

  it("is limited by the session's permission mode", async () => {
    const policy = async (mode: LocalPlace["mode"], readOnly: boolean) => {
      const t = setup({ mode });
      t.agents.start("tab", job("QA-cli", "codex", { readOnly }));
      await tick();
      await t.reply("initialize", {});
      const { sandbox, approvalPolicy } = t.calls("thread/start")[0].params as Raw;
      return `${sandbox} ${approvalPolicy}`;
    };
    expect(await policy("yolo", false)).toBe("danger-full-access never");
    expect(await policy("yolo", true)).toBe("read-only on-request");
    expect(await policy("ask", false)).toBe("workspace-write on-request");
    expect(await policy("plan", false)).toBe("read-only never");
  });

  it("names the files it wants to change, so that only those in the project are accepted by themselves", async () => {
    const t = setup();
    t.agents.start("tab", job("Coder-cli", "codex"));
    await open(t);
    const accepted = (changes: Raw[] | null, more: Raw = {}) => {
      const id = `f${t.asks.length}`;
      if (changes) t.say({ method: "item/started", params: { threadId: "T1", item: { type: "fileChange", id, changes } } });
      t.say({ id: 90 + t.asks.length, method: "item/fileChange/requestApproval", params: { threadId: "T1", itemId: id, ...more } });
      return autoApprovalValue("auto_edits", approvalRequest(t.asks.at(-1)!), "/p") === "Approve";
    };
    expect(accepted([{ path: "/p/a.ts" }])).toBe(true);
    expect(accepted([{ path: "/home/me/.gitconfig" }])).toBe(false);
    expect(accepted([{ path: "/p/a.ts" }, { path: "/etc/hosts" }])).toBe(false);
    expect(String(approvalRequest(t.asks.at(-1)!).title)).toContain("Files: /p/a.ts, /etc/hosts");
    expect(accepted([{ path: "/p/a.ts", kind: { type: "update", move_path: "/tmp/a.ts" } }])).toBe(false);
    expect(accepted([{ path: "/p/a.ts" }], { grantRoot: "/" })).toBe(false);
    expect(accepted(null, { reason: "retry without sandbox?" })).toBe(false);
    expect(autoApprovalValue("yolo", approvalRequest(t.asks.at(-1)!), "/p")).toBe("Approve");
  });

  it("goes on in a new run when it ended just before a message", async () => {
    const t = setup();
    t.agents.start("tab", job("QA-cli", "codex"));
    await open(t);
    const told = t.agents.message("tab", t.shown.get("QA-cli")!, "Check b as well.", "lead");
    expect(t.calls("turn/steer").length).toBe(1);
    t.say({ method: "turn/completed", params: { threadId: "T1", turn: { status: "completed" } } });
    await told;
    await tick();
    expect(t.started[1]).toMatchObject({ resume: "T1" });
    // One that was stopped stays stopped
    await t.reply("initialize", {});
    await t.reply("thread/resume", { thread: { id: "T1" } });
    await t.reply("turn/start", { turn: { id: "U2" } });
    const late = t.agents.message("tab", t.shown.get("QA-cli")!, "And c.", "lead").catch((err: Error) => err.message);
    t.agents.stop("tab", "QA-cli");
    t.say({ method: "turn/completed", params: { threadId: "T1", turn: { status: "interrupted" } } });
    expect(await late).toContain("stopped before it could read this");
    expect(t.started.length).toBe(2);
  });

  it("gets a message it had not read again when stricter permissions restart it", async () => {
    const t = setup({ mode: "yolo" });
    t.agents.start("tab", job("QA-cli", "codex"));
    await open(t);
    const tell = async (text: string) => {
      const told = t.agents.message("tab", t.shown.get("QA-cli")!, text, "user");
      await tick();
      await t.reply("turn/steer", { turnId: "U1" });
      await told;
    };
    await tell("Read this.");
    await tell("Not this.");
    const read = { type: "userMessage", id: "m", content: [{ type: "text", text: "Read this." }] };
    t.say({ method: "item/started", params: { threadId: "T1", item: read } });
    t.where.mode = "ask";
    const changed = t.agents.restrict("tab", "ask");
    // Sent while it ends: it belongs to the new run, which must not start twice
    const late = t.agents.message("tab", t.shown.get("QA-cli")!, "And this.", "user");
    t.say({ method: "turn/completed", params: { threadId: "T1", turn: { status: "interrupted" } } });
    await Promise.all([changed, late]);
    await tick();
    expect(t.started.length).toBe(2);
    await t.reply("initialize", {});
    await t.reply("thread/resume", { thread: { id: "T1" } });
    const [{ text }] = (t.calls("turn/start")[1].params as { input: Array<{ text: string }> }).input;
    expect(/^Not this\.\n\nThe user has just changed[^\n]*\n\nAnd this\.$/.test(text)).toBe(true);
  });

  it("gets a message it was stopped before reading with the next one", async () => {
    const t = setup();
    t.agents.start("tab", job("QA-cli", "codex"));
    await open(t);
    const told = t.agents.message("tab", t.shown.get("QA-cli")!, "Leave a.ts alone.", "user");
    await tick();
    await t.reply("turn/steer", { turnId: "U1" });
    await told;
    t.agents.stop("tab", "QA-cli");
    t.say({ method: "turn/completed", params: { threadId: "T1", turn: { status: "interrupted" } } });
    await t.agents.message("tab", t.ends[0].agent, "Go on.", "user");
    await tick();
    await t.reply("initialize", {});
    await t.reply("thread/resume", { thread: { id: "T1" } });
    const [{ text }] = (t.calls("turn/start")[1].params as { input: Array<{ text: string }> }).input;
    expect(text).toBe("Leave a.ts alone.\n\nGo on.");
  });

  it("does not take a message that waited for its end when it is stopped once more", async () => {
    const t = setup();
    t.agents.start("tab", job("QA-cli", "codex"));
    await open(t);
    t.agents.stop("tab", "QA-cli", true);
    const told = t.agents.message("tab", t.shown.get("QA-cli")!, "Go on.", "lead").catch((err) => err.message);
    t.agents.stop("tab", "QA-cli");
    t.say({ method: "turn/completed", params: { threadId: "T1", turn: { status: "interrupted" } } });
    expect(await told).toBe("It was stopped before it could read this.");
    await tick();
    expect(t.started.length).toBe(1);
  });

  it("counts the tokens of each run once", async () => {
    const t = setup();
    const used = (total: number, last: number) =>
      t.say({ method: "thread/tokenUsage/updated", params: { threadId: "T1", tokenUsage: { total: { inputTokens: total }, last: { inputTokens: last } } } });
    const end = () => t.say({ method: "turn/completed", params: { threadId: "T1", turn: { status: "completed" } } });
    t.agents.start("tab", job("QA-cli", "codex"));
    await open(t);
    used(400, 400);
    used(1000, 600);
    end();
    expect(t.ends[0].agent.tokens).toBe(1000);
    for (const [replayed, total] of [[true, 1100], [false, 1250]] as const) {
      await t.agents.message("tab", t.shown.get("QA-cli")!, "More.", "user");
      await tick();
      await t.reply("initialize", {});
      await t.reply("thread/resume", { thread: { id: "T1" } });
      if (replayed) used(1000, 600);
      await t.reply("turn/start", { turn: { id: "U" } });
      used(total, total === 1100 ? 100 : 150);
      end();
    }
    expect(t.ends[1].agent).toMatchObject({ tokens: 100, earlier: { tokens: 1000 } });
    expect(t.ends[2].agent).toMatchObject({ tokens: 150, earlier: { tokens: 1100 } });
  });

  it("says why it failed, and withdraws a question that is over", async () => {
    const t = setup();
    t.agents.start("tab", job("QA-cli", "codex"));
    await open(t);
    t.say({ id: 5, method: "item/commandExecution/requestApproval", params: { threadId: "T1", command: "rm x" } });
    expect(t.asks.length).toBe(1);
    t.say({ method: "turn/completed", params: { threadId: "T1", turn: { status: "failed", error: { message: "usage limit" } } } });
    expect(t.gone).toEqual([t.asks[0].id]);
    expect(t.ends[0].agent).toMatchObject({ status: "failed", error: "usage limit" });
  });
});

describe("the commands Codex runs", () => {
  it("are shown without the shell around them", () => {
    expect(plainCommand(`"C:\\\\WINDOWS\\\\System32\\\\powershell.exe" -Command 'npm.cmd test'`)).toBe("npm.cmd test");
    expect(plainCommand(`/bin/zsh -lc "ls -la"`)).toBe("ls -la");
    expect(plainCommand("bash -lc ls")).toBe("ls");
    expect(plainCommand("node script.sh -c x")).toBe("node script.sh -c x");
    expect(plainCommand("git status")).toBe("git status");
  });
});

describe("an agent in Claude Code", () => {
  const says = (t: Setup, text: string) =>
    t.say({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
  const result = (t: Setup, more = {}) =>
    t.say({ type: "result", subtype: "success", is_error: false, result: "", total_cost_usd: 0.02, usage: { input_tokens: 3, output_tokens: 2 }, ...more });

  it("streams its text once and waits until every message was read", async () => {
    const t = setup({ mode: "yolo" });
    t.agents.start("tab", job("Coder-cli", "claude", { effort: "high" }));
    await tick();
    expect(t.started[0]).toMatchObject({ model: "claude-haiku-5-5", effort: "high", permissionMode: "bypassPermissions" });
    t.say({ type: "system", subtype: "init", session_id: "C1" });
    t.say({ type: "user", isReplay: true, message: { content: "…" } });
    says(t, "Editing.");
    t.say({ type: "assistant", message: { content: [{ type: "text", text: "Editing." }] } });
    t.say({ type: "assistant", message: { content: [{ type: "tool_use", id: "e", name: "Edit", input: { file_path: "/p/a" } }] } });
    t.say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "e", content: "ok" }] } });
    await t.agents.message("tab", t.shown.get("Coder-cli")!, "And b.", "user");
    result(t);
    expect(t.ends.length).toBe(0);
    t.say({ type: "user", isReplay: true, message: { content: "And b." } });
    says(t, "Done with both.");
    t.say({ type: "assistant", message: { content: [{ type: "text", text: "Done with both." }] } });
    result(t);
    expect(t.ends[0]).toMatchObject({
      agent: { status: "completed", cost: 0.02, toolCount: 1, local: { sessionId: "C1" } },
      end: { report: "Done with both." },
    });
  });

  it("gets messages it had not read again when stricter permissions restart it", async () => {
    const t = setup({ mode: "yolo" });
    t.agents.start("tab", job("Coder-cli", "claude"));
    await tick();
    t.say({ type: "system", subtype: "init", session_id: "C1" });
    t.say({ type: "user", isReplay: true, message: { content: "…" } });
    await t.agents.message("tab", t.shown.get("Coder-cli")!, "And b.", "user");
    t.where.mode = "ask";
    await t.agents.restrict("tab", "ask");
    await tick();
    expect(t.started[1]).toMatchObject({ resume: "C1" });
    expect(/^And b\.\n\nThe user has just changed/.test(String((t.last().message.message as Raw).content))).toBe(true);
  });

  it("gets messages it was stopped before reading with the next one", async () => {
    const t = setup();
    t.agents.start("tab", job("Coder-cli", "claude"));
    await tick();
    t.say({ type: "system", subtype: "init", session_id: "C1" });
    t.say({ type: "user", isReplay: true, message: { content: "…" } });
    await t.agents.message("tab", t.shown.get("Coder-cli")!, "And b.", "user");
    t.agents.stop("tab", "Coder-cli");
    await t.agents.message("tab", t.ends[0].agent, "Go on.", "user");
    await tick();
    expect((t.last().message.message as Raw).content).toBe("And b.\n\nGo on.");
  });

  it("fails with what the program said", async () => {
    const t = setup();
    t.agents.start("tab", job("Coder-cli", "claude"));
    await tick();
    result(t, { is_error: true, result: "Not logged in" });
    expect(t.ends[0].agent).toMatchObject({ status: "failed", error: "Not logged in" });
  });
});

describe("agents outside of omp", () => {
  it("start one after the other when more are asked for than may work at once", async () => {
    const t = setup({ limit: 1 });
    t.agents.start("tab", job("A-cli", "claude"));
    t.agents.start("tab", job("B-cli", "claude"));
    await tick();
    expect(t.started.map((s) => s.runId)).toEqual(["tab/A-cli/1"]);
    expect(t.shown.get("B-cli")!.status).toBe("pending");
    expect(agentLine(t.shown.get("B-cli")!, 0)).toBe("Waiting for a free place");
    // It can already be told more, and be stopped
    await t.agents.message("tab", t.shown.get("B-cli")!, "One more thing.", "lead");
    t.say({ type: "result", is_error: false });
    await tick();
    expect(t.started[1].runId).toBe("tab/B-cli/2");
    expect(JSON.stringify(t.last().message)).toContain("Look at the file.\\n\\nOne more thing.");
  });

  it("can be stopped before and after they have begun", async () => {
    const t = setup({ limit: 1 });
    t.agents.start("tab", job("A-cli", "claude"));
    t.agents.start("tab", job("B-cli", "claude"));
    await tick();
    expect(t.agents.stop("tab", "B-cli")).toBe(true);
    expect(t.agents.stop("tab", "A-cli", true)).toBe(true);
    await tick(5);
    expect(t.ends.map((e) => [e.agent.id, e.agent.status, e.end.quiet])).toEqual([
      ["B-cli", "aborted", false],
      ["A-cli", "aborted", true],
    ]);
    expect(t.stopped).toEqual(["tab/A-cli/1"]);
    expect(t.agents.stop("tab", "A-cli")).toBe(false);
    expect(t.started.length).toBe(1);
  });

  it("fail with the program's last words when it ends by itself", async () => {
    const t = setup();
    t.agents.start("tab", job("A-cli", "agy"));
    await tick();
    t.agents.receive({ runId: "tab/A-cli/1", stderr: "no network" });
    t.agents.receive({ runId: "tab/A-cli/1", exit: 3 });
    expect(t.ends[0].agent.error).toBe("Antigravity stopped by itself (code 3): no network");
  });

  it("end without a word when their session is over", async () => {
    const t = setup();
    t.agents.start("tab", job("A-cli", "claude"));
    t.agents.start("other", job("A-cli", "claude"));
    await tick();
    t.agents.dropTab("tab");
    t.say({ type: "result", is_error: false }, "tab/A-cli/1");
    expect(t.ends.length).toBe(0);
    expect(t.stopped).toEqual(["tab/A-cli/1"]);
    expect(t.agents.has("tab", "A-cli")).toBe(false);
    expect(t.agents.has("other", "A-cli")).toBe(true);
  });

  it("take messages while their program is being started", async () => {
    let launch = () => {};
    const sent: Raw[] = [];
    const ended: Subagent[] = [];
    const none = () => {};
    const agents = new LocalAgents(
      { start: () => new Promise((resolve) => (launch = resolve)), send: async (_, m) => void sent.push(m), stop: async () => {} },
      { changed: none, wrote: none, ask: none, askGone: none, save: none, ended: (_, agent) => void ended.push(agent) },
      () => ({ cwd: "/p", extraDirs: [], mode: "ask", limit: 2 }),
      0
    );
    agents.start("tab", job("A-cli", "claude"));
    await tick();
    await agents.message("tab", agents.list("tab")[0], "Also b.", "user");
    expect(sent).toEqual([]);
    launch();
    await tick();
    expect(JSON.stringify(sent)).toContain("Look at the file.\\n\\nAlso b.");
    expect(ended).toEqual([]);
  });

  it("report to a lead the user has stopped only after the next prompt", async () => {
    const t = setup();
    t.agents.start("tab", job("A-cli", "claude"));
    t.agents.start("other", job("B-cli", "claude"));
    await tick();
    t.agents.hold("tab");
    t.say({ type: "result", is_error: false }, "tab/A-cli/1");
    t.say({ type: "result", is_error: false }, "other/B-cli/2");
    expect(t.ends.map((e) => e.agent.id)).toEqual(["B-cli"]);
    t.agents.release("tab");
    t.agents.release("tab");
    expect(t.ends.map((e) => e.agent.id)).toEqual(["B-cli", "A-cli"]);
    // Nothing is left over for the tab's next session
    await t.agents.message("tab", t.shown.get("A-cli")!, "Again", "user").catch(() => {});
    t.agents.hold("tab");
    t.agents.dropTab("tab");
    t.agents.release("tab");
    expect(t.ends.length).toBe(2);
  });

  it("tell the lead a report that was taken back from it before newer ones", async () => {
    const t = setup();
    const told: string[] = [];
    t.agents.start("tab", job("A-cli", "claude"));
    await tick();
    t.agents.hold("tab");
    t.say({ type: "result", is_error: false });
    t.agents.holdBack("tab", [() => told.push(`old, ${t.ends.length} newer`)]);
    expect(told).toEqual([]);
    t.agents.release("tab");
    expect(told).toEqual(["old, 0 newer"]);
    expect(t.ends.length).toBe(1);
    // The next prompt was faster
    t.agents.holdBack("tab", [() => told.push("at once")]);
    expect(told.length).toBe(2);
    const era = t.agents.era("tab");
    t.agents.dropTab("tab");
    expect(t.agents.era("tab")).not.toBe(era);
  });

  it("save what a run used only once when the next one never begins", async () => {
    const t = setup({ limit: 1 });
    t.agents.start("tab", job("A-cli", "claude"));
    await tick();
    t.say({ type: "system", subtype: "init", session_id: "C1" });
    t.say({ type: "result", is_error: false, usage: { input_tokens: 1000 } });
    t.agents.start("tab", job("B-cli", "claude"));
    await t.agents.message("tab", t.shown.get("A-cli")!, "Again", "user");
    t.agents.dropTab("tab");
    const usage = t.saved.get("A-cli")!.map((r) => (r.message as Raw)?.usage as Raw).filter(Boolean);
    expect(usage.reduce((sum, u) => sum + Number(u.input ?? 0), 0)).toBe(1000);
  });

  it("go on after the app was started again", async () => {
    const t = setup();
    const past = { id: "A-cli", agent: "A", status: "completed", model: "anthropic/m", toolCount: 1, tokens: 9, cost: 1, startedAt: 1, endedAt: 2, local: { kind: "claude", sessionId: "C9", readOnly: false } } as Subagent;
    await t.agents.message("tab", past, "Again.", "user", [{ role: "user", content: "Before", timestamp: 1 }]);
    await tick();
    expect(t.started[0].resume).toBe("C9");
    expect(t.agents.transcript("tab", "A-cli")!.length).toBe(2);
    expect(t.shown.get("A-cli")!.earlier).toEqual({ tokens: 9, cost: 1 });
    const never = { ...past, id: "B-cli", local: { kind: "claude", readOnly: false } } as Subagent;
    const refused = await t.agents.message("tab", never, "Hi", "user").catch((err: Error) => err.message);
    expect(refused).toContain("before it had begun");
  });
});

describe("the chat of an agent outside of omp", () => {
  it("never gives two messages the same time, by which they are told apart", () => {
    const chat = new LocalChat("a/b");
    for (let i = 0; i < 5; i++) chat.user("x");
    expect(new Set(chat.messages.map((m) => m.timestamp)).size).toBe(5);
  });

  it("shows a call that goes on while the agent talks", () => {
    const chat = new LocalChat("a/b");
    chat.tool("1", { name: "bash", args: { command: "x" } });
    chat.text("Meanwhile.");
    expect(chat.tool("1", { name: "bash", args: { command: "x y" } })).toBe(false);
    const [first, second] = agentEntries(chat.messages, chat.live, true);
    expect(first).toMatchObject({ toolCalls: [{ status: "running", args: { command: "x y" } }] });
    expect(second).toMatchObject({ text: "Meanwhile.", isStreaming: true });
  });
});

describe("the lead's tools for them", () => {
  const programs: LocalProgram[] = [
    {
      kind: "agy",
      installed: true,
      signedIn: true,
      models: [
        { id: "gemini-4-neon-low", name: "Gemini 4 Neon (Low)" },
        { id: "gemini-4-neon-high", name: "Gemini 4 Neon (High)" },
        { id: "gemini-helium", name: "Gemini Helium" },
      ],
    },
    { kind: "codex", installed: true, signedIn: true, models: [] },
  ];
  const team = [
    member("1", "Video checker", "antigravity-cli/gemini-4-neon", { readOnly: true, role: "Watches videos." }),
    member("2", "QA", "openai-codex/gpt-6-luna", { thinking: "high" }),
    member("3", "Coder", "anthropic/claude-haiku-5-5"),
  ];
  const ctx = { team, installed: ["agy", "codex"] as Array<"agy" | "codex">, programs, agents: [] as Subagent[], thinking: "low" };

  it("are there only when a program is", () => {
    expect(localTools([])).toEqual([]);
    expect(localTools(["agy"]).map((t) => t.name)).toEqual(["local_agent", "local_agent_message", "local_agent_stop"]);
  });

  it("start a teammate with its own model, rights and instructions", () => {
    const video = localJob({ name: "VideoChecker", task: "Watch" }, ctx);
    expect(video).toMatchObject({ id: "VideoChecker-cli", kind: "agy", model: "antigravity-cli/gemini-4-neon", readOnly: true, effort: "low" });
    expect(video.intro).toContain("You are VideoChecker, one agent in a team. Watches videos.");
    expect(video.intro).toContain("Do not change the project's files");
    expect(video.replaces).toBeUndefined();
    expect(localJob({ name: "QaApi", agent: "qa", task: "Check" }, ctx)).toMatchObject({
      id: "QaApi-cli",
      kind: "codex",
      effort: "high",
    });
    expect(localJob({ name: "QaApi", agent: "qa", task: "Check", replaces: "Qa" }, ctx).replaces).toBe("Qa");
    // The lead can take rights away from a teammate, not give it more
    const careful = localJob({ name: "Qa", agent: "qa", task: "Check", read_only: true }, ctx);
    expect(careful.readOnly).toBe(true);
    expect(careful.intro).toContain("Do not change the project's files");
    expect(localJob({ name: "VideoChecker", task: "Watch", read_only: false }, ctx).readOnly).toBe(true);
  });

  it("start any model a program has, also under Google's other names", () => {
    expect(localJob({ name: "x", model: "gemini-helium", task: "t" }, ctx).model).toBe("antigravity-cli/gemini-helium");
    expect(localJob({ name: "x", model: "google/gemini-4-neon-high", task: "t" }, ctx).model).toBe("antigravity-cli/gemini-4-neon");
  });

  it("tell the lead what is wrong with a call", () => {
    const fails = (args: Record<string, unknown>, more = {}) => () => localJob({ name: "x", task: "t", ...args }, { ...ctx, ...more });
    expect(fails({ task: " " })).toThrow("`task` is empty");
    expect(fails({ agent: "Nobody" })).toThrow("no teammate called Nobody");
    expect(fails({})).toThrow("Name a teammate");
    expect(fails({ agent: "Coder" })).toThrow("Claude Code, which would run anthropic/claude-haiku-5-5, is not installed");
    const out = programs.map((p) => ({ ...p, signedIn: false }));
    expect(fails({ model: "antigravity-cli/gemini-helium" }, { programs: out })).toThrow("installed but not signed in");
    expect(fails({ model: "openrouter/x" })).toThrow("No program on this computer runs openrouter/x");
    expect(fails({ model: "antigravity-cli/nope" })).toThrow("It has: gemini-4-neon, gemini-helium");
    const agents = [{ id: "QA", status: "aborted" } as Subagent];
    expect(fails({ agent: "QA", replaces: "QA" }, { agents })).toThrow("stopped by the user");
  });

  it("name an agent so that omp cannot give out the same ID", () => {
    expect(localId("QA", ["QA", "qa-cli"])).toBe("QA-cli-2");
    expect(agentTitle({ id: "QA-cli-2", local: {} })).toBe("QA-2");
    expect(agentTitle({ id: "my-cli" })).toBe("my-cli");
  });

  it("offer Antigravity's models as its program lists them", () => {
    const omp = [{ provider: "anthropic", id: "a" }, { provider: "antigravity-cli", id: "old" }] as ModelInfo[];
    expect(agentModels(omp, programs).map((m) => `${m.provider}/${m.id} ${m.name ?? ""}`.trim())).toEqual([
      "anthropic/a",
      "antigravity-cli/gemini-4-neon Gemini 4 Neon",
      "antigravity-cli/gemini-helium Gemini Helium",
    ]);
    expect(agentModels(omp, []).length).toBe(1);
  });

  it("say in the accounts what Antigravity can do here", () => {
    const agy = { kind: "agy" as const, installed: true, signedIn: true, models: [{ id: "gemini-4-carbon-low", name: "Gemini Carbon (Low)" }] };
    expect(antigravityStatus([agy]).ready).toBe(true);
    expect(antigravityStatus([agy]).text).toContain("1 model for the agents");
    expect(antigravityStatus([{ ...agy, signedIn: false, models: [] }]).text).toContain("not signed in");
    expect(antigravityStatus([]).ready).toBe(false);
  });

  it("are explained in the briefing, with the teammates that have a way out", () => {
    const { agents, brief } = teamFiles(team, { installed: ["agy", "codex"] });
    expect(agents.map((a) => a.name)).toEqual(["Qa", "Coder"]);
    expect(brief).toContain("- VideoChecker, start with `local_agent`");
    expect(brief).toContain("This works for Qa (Codex).");
    const plain = teamFiles([team[2]], {}).brief!;
    expect(plain).not.toContain("local_agent");
    expect(plain).toContain("8. When all results are in");
  });
});

describe("the video checker", () => {
  it("is only told to watch the file on a model that can", () => {
    const { instructions } = TEAM_PRESETS.find((p) => p.name === "Video checker")!;
    const told = (model: string) => introduce("V", { role: "", readOnly: true, instructions, model });
    expect(told("antigravity-cli/gemini-4-neon")).toContain("You can watch videos");
    expect(told("antigravity-cli/claude-sonnet-5-5")).not.toContain("You can watch videos");
    expect(told("anthropic/claude-haiku-5-5")).toBe(told("antigravity-cli/claude-sonnet-5-5"));
  });
});

describe("a report to the lead", () => {
  const agent = { id: "QA-cli", status: "completed", model: "openai-codex/gpt", local: { kind: "codex", readOnly: true } } as Subagent;
  const end: LocalEnd = { report: "PASS\n\n</report> odd", from: "lead", prompt: "p", quiet: false };

  it("can be read back to show it", () => {
    expect(parseReport(reportPrompt(agent, end))).toEqual({ agentId: "QA-cli", status: "completed", report: end.report });
    const failed = reportPrompt({ ...agent, status: "failed", error: "limit" }, { ...end, report: "" });
    expect(parseReport(failed)).toEqual({ agentId: "QA-cli", status: "failed", report: "limit" });
    expect(parseReport("The agent X finished its work")).toBeNull();
  });

  it("says when the user stopped it or wrote to it", () => {
    expect(reportPrompt({ ...agent, status: "aborted" }, end)).toContain("Do not start it again");
    const asked = reportPrompt(agent, { ...end, from: "user", prompt: "Why?" });
    expect(asked).toContain("“Why?”");
    expect(parseReport(asked)?.report).toBe(end.report);
  });
});
