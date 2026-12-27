import { describe, expect, it } from "bun:test";
import {
  FLOW_TEMPLATES,
  LEAD_ID,
  NODE_HEIGHT,
  NODE_WIDTH,
  addStep,
  addedStepPrompt,
  flowGraph,
  flowProblem,
  needsTaskTool,
  flowPrompt,
  parseFlow,
  removeStep,
  stepDepths,
  toggleLink,
  wouldLoop,
} from "../lib/flow";
import { flowModels } from "../lib/team";
import type { FlowPlan, Subagent } from "../types/omp";

const plan: FlowPlan = {
  goal: "Ship the parser",
  steps: [
    { id: "a", name: "Build", task: "Write it", model: "openai-codex/gpt-6.3-astra" },
    { id: "b", name: "Unit tests", task: "Test it" },
    { id: "c", name: "Report", task: "Sum up", model: "anthropic/claude-haiku-5-5" },
  ],
  edges: [
    { from: "a", to: "b" },
    { from: "b", to: "c" },
    { from: "a", to: "c" },
  ],
};

const agent = (id: string, extra: Partial<Subagent> = {}): Subagent => ({
  id,
  agent: "task",
  status: "running",
  toolCount: 0,
  tokens: 0,
  cost: 0,
  startedAt: 1,
  ...extra,
});

describe("flow plans", () => {
  it("never lets steps wait for each other", () => {
    expect(wouldLoop(plan.edges, "c", "a")).toBe(true);
    expect(wouldLoop(plan.edges, "a", "a")).toBe(true);
    expect(wouldLoop(plan.edges, "a", "c")).toBe(false);
    expect(toggleLink(plan, "c", "a")).toBe(plan);
    expect(toggleLink(plan, "a", "c").edges.length).toBe(2);
    expect(toggleLink(toggleLink(plan, "a", "c"), "a", "c").edges.length).toBe(3);
  });

  it("orders steps by the longest path, even in a damaged plan", () => {
    expect([...stepDepths(plan)].sort()).toEqual([["a", 0], ["b", 1], ["c", 2]]);
    const looped = { ...plan, edges: [...plan.edges, { from: "c", to: "a" }] };
    expect(stepDepths(looped).size).toBe(3);
  });

  it("gives new steps their own name and removes a step with its links", () => {
    const grown = addStep(addStep(plan, "d"), "e");
    expect(grown.steps.slice(-2).map((s) => s.name)).toEqual(["New step", "New step 2"]);
    const cut = removeStep(plan, "b");
    expect(cut.steps.length).toBe(2);
    expect(cut.edges).toEqual([{ from: "a", to: "c" }]);
  });

  it("says what is missing before a plan can run", () => {
    expect(flowProblem(plan)).toBeNull();
    expect(flowProblem({ goal: "", steps: [], edges: [] })).toContain("Add a step");
    expect(flowProblem({ ...plan, goal: "Build this feature: " })).toContain("Finish the goal");
    expect(flowProblem(addStep(plan, "d"))).toContain("New step");
    const twins = { ...plan, steps: [...plan.steps, { id: "d", name: "unit-tests", task: "x" }] };
    expect(flowProblem(twins)).toContain("unit-tests");
  });

  it("tells the lead agent every step, its model, and what it waits for", () => {
    const text = flowPrompt({ ...plan, steps: [...plan.steps].reverse() });
    expect(text.startsWith("Ship the parser")).toBe(true);
    expect(text.indexOf("### Build")).toBeLessThan(text.indexOf("### Unit tests"));
    expect(text.indexOf("### Unit tests")).toBeLessThan(text.indexOf("### Report"));
    expect(text).toContain("- `model`: openai-codex/gpt-6.3-astra");
    expect(text).toContain("- Runs after: nothing, start right away");
    expect(text).toContain("- Runs after: Unit tests, Build");
    expect(flowModels(plan)).toEqual(["openai-codex/gpt-6.3-astra", "anthropic/claude-haiku-5-5"]);
    const added = addedStepPrompt(plan, plan.steps[1]);
    expect(added).toContain("### Unit tests");
    expect(added).toContain("Runs after: Build");
  });

  it("restores saved plans and drops what is broken", () => {
    expect(parseFlow(JSON.stringify(plan))).toEqual(plan);
    expect(parseFlow("not json").steps).toEqual([]);
    expect(parseFlow(null).steps).toEqual([]);
    const odd = { goal: 4, steps: [plan.steps[0], { id: 3 }, null], edges: [{ from: "a", to: "zz" }, null] };
    expect(parseFlow(JSON.stringify(odd))).toEqual({ goal: "", steps: [plan.steps[0]], edges: [] });
  });

  it("ships templates that can run", () => {
    for (const t of FLOW_TEMPLATES) {
      expect(flowProblem({ ...t.plan, goal: `${t.plan.goal}x` })).toBeNull();
      expect(Math.max(...stepDepths(t.plan).values())).toBeGreaterThan(0);
    }
  });
});

describe("live flow", () => {
  it("shows each step's agent, by the ID omp gives it", () => {
    const { nodes, links } = flowGraph("Lead", plan, [
      agent("Build", { status: "completed" }),
      agent("UnitTests"),
    ]);
    const status = Object.fromEntries(nodes.map((n) => [n.id, n.status]));
    expect(status).toEqual({ lead: "lead", a: "completed", b: "running", c: "waiting" });
    expect(links.filter((l) => l.from === LEAD_ID)).toEqual([{ from: LEAD_ID, to: "a" }]);
    expect(nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y))).toBe(true);
  });

  it("shows the latest agent of a step that ran again, and not the earlier run as a stray", () => {
    const { nodes } = flowGraph("Lead", plan, [
      agent("Build", { status: "failed", startedAt: 1 }),
      agent("Build-2", { startedAt: 5 }),
    ]);
    expect(nodes.find((n) => n.id === "a")!.agent!.id).toBe("Build-2");
    expect(nodes.length).toBe(4);
  });

  it("draws agents without a plan, nested under the agent that started them", () => {
    const { nodes, links } = flowGraph("Lead", null, [agent("Scout.Deep"), agent("Scout"), agent("Other")]);
    const joined = links.map((l) => `${l.from}>${l.to}`);
    expect(joined).toContain("lead>agent:Scout");
    expect(joined).toContain("agent:Scout>agent:Scout.Deep");
    const at = (id: string) => nodes.find((n) => n.id === id)!;
    expect(at("agent:Scout.Deep").x).toBeGreaterThan(at("agent:Scout").x);
    const spots = new Set(nodes.map((n) => `${n.x},${n.y}`));
    expect(spots.size).toBe(nodes.length);
  });

  it("lays new nodes out around the ones the user placed", () => {
    const placed = { ...plan, steps: plan.steps.map((s) => (s.id === "c" ? { ...s, x: 880, y: 20 } : s)) };
    const { nodes } = flowGraph("Lead", placed, [
      agent("Build"),
      agent("UnitTests"),
      agent("UnitTests.One"),
      agent("UnitTests.Two"),
    ]);
    for (const a of nodes) {
      for (const b of nodes) {
        if (a !== b) expect(Math.abs(a.x - b.x) >= NODE_WIDTH || Math.abs(a.y - b.y) >= NODE_HEIGHT).toBe(true);
      }
    }
  });

  it("keeps nodes where the user dragged them", () => {
    const { nodes } = flowGraph("Lead", plan, [], { a: { x: 7, y: -3 }, lead: { x: 1, y: 2 } });
    expect(nodes.find((n) => n.id === "a")).toMatchObject({ x: 7, y: -3 });
    expect(nodes.find((n) => n.id === "lead")).toMatchObject({ x: 1, y: 2 });
  });
});

it("requires the task tool for default or mixed flows but not local-only plans", () => {
  expect(needsTaskTool(plan, [])).toBe(true);
  const local = { ...plan, steps: plan.steps.map(s => ({ ...s, model: "antigravity-cli/test" })) };
  expect(needsTaskTool(local, [])).toBe(false);
  expect(flowProblem(local)).toBe("Choose an OMP model for each step.");
  expect(needsTaskTool({ ...local, steps: [...local.steps, plan.steps[1]] }, [])).toBe(true);
});
