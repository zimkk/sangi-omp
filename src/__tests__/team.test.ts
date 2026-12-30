import { describe, expect, it } from "bun:test";
import { agentsBlocked, sessionStage } from "../lib/orchestration";
import { mergeAppSettings } from "../lib/brandThemes";
import { fileMention, hydrateHistoryMessages } from "../lib/ompProtocol";
import { flowGraph, flowProblem, flowPrompt } from "../lib/flow";
import {
  agentCost,
  agentEntries,
  agentLine,
  agentTokens,
  applyLifecycle,
  applyProgress,
  assignments,
  parseRelay,
  relayPrompt,
  restoreAgents,
  summarize,
  transcriptMessages,
} from "../lib/subagents";
import {
  TEAM_PRESETS,
  agentName,
  agentNames,
  flowModels,
  fromPreset,
  parseTeam,
  sessionOverlay,
  teamFiles,
  teamProblems,
} from "../lib/team";
import type { FlowPlan, ModelInfo, SessionTab, TeamMember } from "../types/omp";

const member = (id: string, extra: Partial<TeamMember> = {}): TeamMember => ({
  id,
  name: id,
  role: "",
  model: "anthropic/claude-haiku-5-5",
  thinking: "",
  readOnly: false,
  instructions: "",
  ...extra,
});

const team = [
  member("c", { name: "Coder", role: "Writes code." }),
  member("q", { name: "QA manager", role: 'Says "no"\nto bugs: all', model: "openai-codex/gpt-6-luna", thinking: "high", readOnly: true }),
];

const models = [
  { provider: "anthropic", id: "claude-haiku-5-5" },
  { provider: "openai-codex", id: "gpt-6-luna" },
  { provider: "antigravity-cli", id: "gemini-4-neon" },
] as ModelInfo[];

describe("agent names", () => {
  it("makes names omp accepts", () => {
    expect(agentName("QA manager")).toBe("QaManager");
    expect(agentName("vidéo-checker 2")).toBe("VideoChecker2");
    expect(agentName("main")).toBe("MainAgent");
    expect(agentName("測試")).toBe("");
    expect(agentName("x".repeat(80)).length).toBe(32);
  });
  it("adds a word to plain numbers, which omp would rename", () => {
    const names = agentNames(["1", "2 b", "007"].map((name, i) => ({ id: String(i), name })), "Step");
    expect([...names.values()]).toEqual(["Step1", "2B", "Step007"]);
  });
  it("never gives two agents one name", () => {
    const names = agentNames(
      ["Build", "build", "建", "x".repeat(40), "x".repeat(41)].map((name, i) => ({ id: String(i), name })),
      "Step"
    );
    expect([...names.values()].slice(0, 3)).toEqual(["Build", "Build2", "Step3"]);
    expect(new Set([...names.values()].map((n) => n.toLowerCase())).size).toBe(5);
    expect([...names.values()].every((n) => n.length <= 32)).toBe(true);
  });
});

describe("an agent's chat", () => {
  const call = (id: string) => ({
    role: "assistant",
    timestamp: 1,
    content: [{ type: "toolCall", id, name: "bash", arguments: { command: "x" } }],
  });
  const statuses = (messages: unknown[], running: boolean) =>
    agentEntries(messages, null, running).flatMap((e) =>
      e.kind === "assistant" ? e.toolCalls.map((t) => t.status) : []
    );
  it("shows a tool as done only once its result is there", () => {
    const answered = { role: "toolResult", toolCallId: "1", content: [{ type: "text", text: "ok" }] };
    expect(statuses([call("1"), answered, call("2")], true)).toEqual(["success", "running"]);
    expect(statuses([call("2")], false)).toEqual(["error"]);
  });
});

describe("a session's team", () => {
  it("becomes agent files that keep each agent's model, effort, and limits", () => {
    const { agents, brief } = teamFiles(team);
    expect(agents.map((a) => a.name)).toEqual(["Coder", "QaManager"]);
    const qa = agents[1].content;
    expect(qa.startsWith('---\nname: "QaManager"\n')).toBe(true);
    expect(qa).toContain('description: "Says \\"no\\" to bugs: all"\n');
    expect(qa).toContain('model: "openai-codex/gpt-6-luna"\n');
    expect(qa).toContain('thinking-level: "high"\n');
    expect(qa).toContain("tools: read, grep, glob, bash\n");
    expect(agents[0].content).not.toContain("tools:");
    expect(brief).toContain("- QaManager, model `openai-codex/gpt-6-luna`: Says");
  });
  it("leaves out agents without a name or model", () => {
    expect(teamFiles([member("a", { model: "" }), member("b", { name: " " })])).toEqual({ agents: [] });
    expect(sessionOverlay({ team: [member("a", { model: "" })] })).toBeUndefined();
  });
  it("switches agents on and allows exactly the team's models", () => {
    expect(JSON.parse(sessionOverlay({ team })!)).toEqual({
      task: {
        perCallModel: "on",
        maxRecursionDepth: 1,
        eager: "preferred",
        capEffortAtParent: false,
        maxConcurrency: 6,
      },
      modelRoles: {
        "team-coder": "anthropic/claude-haiku-5-5",
        "team-qamanager": "openai-codex/gpt-6-luna",
      },
    });
  });
  it("adds a plan's own models once, the user's limit, and nesting", () => {
    const overlay = JSON.parse(
      sessionOverlay({
        team: [team[0]],
        models: ["anthropic/claude-haiku-5-5", "a/x", "a/x", "broken"],
        maxAgents: 2,
        nested: true,
      })!
    );
    expect(overlay.modelRoles).toEqual({ "team-coder": "anthropic/claude-haiku-5-5", "team-model-1": "a/x" });
    expect(overlay.task).toEqual({ perCallModel: "on", maxRecursionDepth: 2, eager: "preferred", maxConcurrency: 2 });
  });
  it("switches agents on for a plan that names no model", () => {
    expect(sessionOverlay({})).toBeUndefined();
    expect(JSON.parse(sessionOverlay({ models: [] })!).task.maxRecursionDepth).toBe(1);
  });
  it("says what keeps an agent from starting", () => {
    const problems = teamProblems(
      [
        ...team,
        member("n", { name: "" }),
        member("m", { model: "" }),
        member("g", { model: "google/gemini" }),
        member("a", { model: "antigravity-cli/gemini-4-neon" }),
      ],
      models.slice(0, 2)
    );
    expect([...problems.keys()]).toEqual(["n", "m", "g", "a"]);
    expect(problems.get("a")).toContain("Antigravity program (agy)");
    // The list of models is still loading
    expect(teamProblems([member("g", { model: "google/gemini" })], []).size).toBe(0);
  });
  it("picks presets from the providers the user is signed in to, Antigravity only for videos", () => {
    const picked = TEAM_PRESETS.map((p, i) => fromPreset(p, String(i), models, [], 0).model.split("/")[0]);
    expect(picked).toEqual(["anthropic", "openai-codex", "antigravity-cli"]);
    const video = (offered: ModelInfo[]) => fromPreset(TEAM_PRESETS[2], "x", offered, [], 0).instructions;
    expect(video(models)).toContain("You can watch videos");
    expect(video(models.slice(0, 2))).toContain("still frames of a video");
    expect(fromPreset(TEAM_PRESETS[0], "x", [models[2]], [], 0).model).toBe("");
    const other = { provider: "zai", id: "glm-5" };
    expect(fromPreset(TEAM_PRESETS[0], "x", [models[2], other], [], 0).model).toBe("zai/glm-5");
  });
  it("lets only agents that may edit start their own", () => {
    const [coder, qa] = teamFiles(team, { nested: true }).agents;
    expect(coder.content).toContain('spawns: "*"\n');
    expect(qa.content).not.toContain("spawns");
    expect(teamFiles(team).agents[0].content).not.toContain("spawns");
  });
  it("holds agents to the lead's effort when another one has its own", () => {
    expect(teamFiles(team, { thinking: "low" }).agents[0].content).toContain('thinking-level: "low"\n');
    expect(teamFiles([team[0]], { thinking: "low" }).agents[0].content).not.toContain("thinking-level");
  });
  it("keeps an agent whose name is being retyped", () => {
    expect(parseTeam([{ ...team[0], name: "" }]).length).toBe(1);
    expect(teamFiles([{ ...team[0], name: "" }]).agents).toEqual([]);
  });
  it("survives damaged settings", () => {
    expect(parseTeam("x")).toEqual([]);
    expect(parseTeam([null, 3, { name: "A" }, { id: "a", name: "A", readOnly: "yes" }])).toEqual([
      member("a", { name: "A", model: "" }),
    ]);
    expect(mergeAppSettings({ team } as never).team).toEqual(team);
    expect("ompExtensions" in mergeAppSettings({} as never)).toBe(false);
  });
});

describe("what agents report", () => {
  const started = { id: "QaManager", agent: "QaManager", parentToolCallId: "call_1", index: 1, status: "started" };
  const progress = (extra: Record<string, unknown>) => ({ progress: { id: "QaManager", status: "running", ...extra } });

  it("shows the model without its effort, and warns when omp used another one", () => {
    let list = applyLifecycle([], started, 1);
    list = applyProgress(list, progress({ resolvedModel: "openai-codex/gpt-6-luna:low", resolvedThinkingLevel: "low" }), 2);
    expect(list[0]).toMatchObject({ model: "openai-codex/gpt-6-luna", toolCallId: "call_1", index: 1 });
    expect(list[0].askedModel).toBeUndefined();
    list = applyProgress(list, progress({ resolvedModel: "a/x", modelOverride: ["b/y"], resolvedModelIsFallback: true }), 3);
    expect(list[0]).toMatchObject({ model: "a/x", askedModel: "b/y" });
  });

  it("says when an agent waits for its provider, and stops saying so", () => {
    const retryState = { attempt: 2, maxAttempts: 5, delayMs: 4000, startedAtMs: 1000, errorMessage: "429" };
    let list = applyProgress(applyLifecycle([], started, 1), progress({ retryState }), 2);
    expect(agentLine(list[0], 2000)).toBe("Waiting for its provider, retry 2 of 5 in 3s");
    list = applyProgress(list, progress({ currentTool: "bash" }), 3);
    expect(agentLine(list[0], 2000)).toBe("bash");
  });

  it("keeps the reason of a failure that arrives after the end", () => {
    let list = applyLifecycle([], started, 1);
    list = applyLifecycle(list, { ...started, status: "failed" }, 2);
    list = applyProgress(list, { progress: { id: "QaManager", status: "failed", retryFailure: { attempt: 5, errorMessage: "429" } } }, 3);
    expect(agentLine(list[0], 4)).toBe("Failed: 429");
  });

  it("counts every run of an agent that was called again", () => {
    let list = applyProgress(applyLifecycle([], started, 1), progress({ tokens: 100, cost: 1 }), 2);
    list = applyLifecycle(list, { ...started, status: "completed" }, 3);
    list = applyLifecycle(list, started, 4);
    list = applyProgress(list, progress({ tokens: 10, cost: 0.5 }), 5);
    expect(list.length).toBe(1);
    expect([agentTokens(list[0]), agentCost(list[0])]).toEqual([110, 1.5]);
    expect(summarize(list)).toMatchObject({ tokens: 110, cost: 1.5, running: 1 });
  });

  it("ignores agents of a session that is over", () => {
    expect(applyLifecycle([], { ...started, status: "completed" }, 1)).toEqual([]);
    expect(applyProgress([], { progress: { id: "QaManager", status: "completed" } }, 1)).toEqual([]);
  });

  it("restores the agents of a resumed session once", () => {
    const past = (id: string, stopReason: string | null, error: string | null = null) => ({
      id, stopReason, error, sessionFile: "s", model: "a/x", assignment: "Do it", startedAt: 1, endedAt: 5, toolCount: 1, tokens: 2, cost: 3,
    });
    const live = applyLifecycle([], { ...started, id: "Coder" }, 9);
    const list = restoreAgents(live, [past("Coder", "stop"), past("Coder-2", "stop"), past("Qa", "error", "429"), past("X", null)]);
    expect(list.map((a) => [a.id, a.agent, a.status])).toEqual([
      ["Coder-2", "Coder", "completed"],
      ["Qa", "Qa", "failed"],
      ["X", "X", "aborted"],
      ["Coder", "QaManager", "running"],
    ]);
  });

  it("shows an agent's chat with the messages others sent it", () => {
    const irc = (details: object) => ({ type: "custom_message", customType: "irc:incoming", content: "<irc>…", details });
    const messages = transcriptMessages([
      { type: "session_init" },
      { type: "message", message: { role: "user", attribution: "agent", content: "Do it" } },
      irc({ from: "Main", message: "Hurry", fromParent: true }),
      irc({ from: "Coder", message: "Done", fromParent: false }),
      { type: "custom_message", customType: "async-result", content: "x" },
      null,
    ]);
    expect(messages.map((m) => m.content)).toEqual(["Do it", "Hurry", "From Coder: Done"]);
    expect(hydrateHistoryMessages(messages, true).length).toBe(3);
  });

  it("recognises its own requests to pass a message on", () => {
    const message = "First line\n\nwith <message> tags";
    expect(parseRelay(relayPrompt("Coder-2", message))).toEqual({ agentId: "Coder-2", message });
    expect(parseRelay("Send this message to the agent Coder, please")).toBeNull();
  });

  it("reads both forms of a task call", () => {
    expect(assignments({ context: "c", tasks: [{ name: "Coder", agent: "Coder", model: "a/x", task: "Go" }, null, { agent: "Qa", task: "Look" }] })).toEqual([
      { name: "Coder", model: "a/x", task: "Go" },
      { name: "Qa", model: undefined, task: "Look" },
    ]);
    expect(assignments({ agent: "task", task: "Go" }).length).toBe(1);
    expect(assignments({})).toEqual([]);
    expect(assignments({ tasks: [{ name: "A", steps: ["Look", { task: "Fix" }] }] })[0].task).toBe("1. Look\n2. Fix");
  });
});

describe("sessions with a team", () => {
  const tab = (extra: Partial<SessionTab>) =>
    ({ connectionStatus: "ready", ompState: {}, team: [], subagents: [], pendingUiRequests: [], entries: [], ...extra }) as unknown as SessionTab;

  it("counts as working until every agent has reported back", () => {
    expect(sessionStage(tab({ awaitingAgents: true }))).toBe("working");
  });
  it("notices when omp offers no agents", () => {
    const off = { ompState: { canStartAgents: false } };
    expect(agentsBlocked(tab({ ...off, team }))).toBe(true);
    expect(agentsBlocked(tab(off))).toBe(false);
    const step = { id: "a", name: "Check", task: "Read the title" };
    const flow = { steps: [step], goal: "", edges: [] };
    expect(agentsBlocked(tab({ ...off, flow }))).toBe(true);
    expect(agentsBlocked(tab({ flow }))).toBe(false);
    const local = { ...flow, steps: [{ ...step, model: "antigravity-cli/test" }] };
    expect(agentsBlocked(tab({ ...off, flow: local }))).toBe(false);
    expect(agentsBlocked(tab({ team }))).toBe(false);
    expect(agentsBlocked(tab({ ...off, team, connectionStatus: "connecting" }))).toBe(false);
  });
  it("shows an agent its assignment, but not the lead's internal messages in the chat", () => {
    const messages = [{ role: "user", attribution: "agent", content: "Build it" }];
    expect(hydrateHistoryMessages(messages)).toEqual([]);
    expect(hydrateHistoryMessages(messages, true).length).toBe(1);
  });
  it("quotes paths omp would otherwise cut", () => {
    expect(fileMention("src/a.ts")).toBe("@src/a.ts");
    expect(fileMention("C:\\My videos\\a b.mp4")).toBe('@"C:\\My videos\\a b.mp4"');
  });
});

describe("plans with a team", () => {
  const plan: FlowPlan = {
    goal: "Ship it",
    steps: [
      { id: "1", name: "Write code", task: "Code", member: "c" },
      { id: "2", name: "Check", task: "Test", member: "q" },
      { id: "3", name: "Report", task: "Sum up", model: "a/x" },
    ],
    edges: [{ from: "1", to: "2" }],
  };
  it("gives each step to its agent, on that agent's model", () => {
    const text = flowPrompt(plan, team);
    expect(text).toContain("- `name`: WriteCode\n- `agent`: Coder\n- `model`: anthropic/claude-haiku-5-5");
    expect(text).toContain("- `name`: Check\n- `agent`: QaManager\n- `model`: openai-codex/gpt-6-luna");
    expect(flowModels(plan)).toEqual(["a/x"]);
  });
  it("stops when a step's agent has left the team", () => {
    expect(flowProblem(plan, team)).toBeNull();
    expect(flowProblem(plan, [team[0]])).toContain("Check");
  });
  it("finds a step's agent by name, also when omp numbered it", () => {
    let list = applyLifecycle([], { id: "WriteCode", status: "started" }, 1);
    list = applyLifecycle(list, { id: "WriteCode-2", status: "started" }, 2);
    list = applyLifecycle(list, { id: "Helper", status: "started" }, 3);
    const { nodes } = flowGraph("Lead", plan, list);
    expect(nodes.find((n) => n.id === "1")!.agent!.id).toBe("WriteCode-2");
    expect(nodes.filter((n) => n.agent).map((n) => n.agent!.id).sort()).toEqual(["Helper", "WriteCode-2"]);
  });
});
