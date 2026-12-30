import { describe, expect, it } from "bun:test";
import {
  FLOW_TEMPLATES,
  NO_HISTORY,
  downwards,
  runOutcome,
  fitsDown,
  placeAfter,
  applyTemplate,
  findProblem,
  flowProgress,
  noteChange,
  stepHistory,
  whyWaiting,
  type PlanHistory,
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
  expect(/^The model of “.+” cannot run in a flow/.test(flowProblem(local) ?? "")).toBe(true);
  expect(needsTaskTool({ ...local, steps: [...local.steps, plan.steps[1]] }, [])).toBe(true);
});

describe("undo in the designer", () => {
  it("goes back one change at a time, and forward again", () => {
    const cleared: FlowPlan = { goal: "", steps: [], edges: [] };
    const history = noteChange(NO_HISTORY, plan, "clear", 0);
    const back = stepHistory(history, cleared, -1)!;
    expect(back.plan).toBe(plan);
    expect(stepHistory(back.history, back.plan, -1)).toBe(null);
    expect(stepHistory(back.history, back.plan, 1)!.plan).toBe(cleared);
  });

  it("counts typing in one field or one drag once", () => {
    let history = noteChange(NO_HISTORY, plan, "a name", 0);
    history = noteChange(history, { ...plan, goal: "x" }, "a name", 900);
    history = noteChange(history, { ...plan, goal: "y" }, "a name", 1800);
    expect(history.past).toEqual([plan]);
    expect(noteChange(history, { ...plan, goal: "z" }, "a name", 9000).past.length).toBe(2);
    // A drag reports the plan from before it, also after the pointer rested
    expect(noteChange(history, plan, "a name", 9000).past.length).toBe(1);
    expect(noteChange(history, plan, "b name", 1900).past.length).toBe(2);
  });

  it("drops what was undone after a new change, and keeps the last 50", () => {
    let history = { past: [], future: [plan] } as PlanHistory;
    for (let i = 0; i < 80; i++) history = noteChange(history, plan, `change ${i}`, i);
    expect(history.future).toEqual([]);
    expect(history.past.length).toBe(50);
  });
});

describe("templates", () => {
  const [build, review] = FLOW_TEMPLATES.map((t) => t.plan);
  it("keep the goal the user typed", () => {
    expect(applyTemplate(build, { ...plan, goal: "Add dark mode" }).goal).toBe("Build this feature: Add dark mode");
    expect(applyTemplate(review, { ...plan, goal: "Look at the parser" }).goal).toBe("Look at the parser");
    expect(applyTemplate(review, { ...plan, goal: "" }).goal).toBe(review.goal);
    // The start of another template is not a goal
    expect(applyTemplate(review, { ...plan, goal: build.goal }).goal).toBe(review.goal);
  });
});

describe("a run at a glance", () => {
  const at = (agents: Subagent[]) => flowGraph("Lead", plan, agents).nodes;
  const done = agent("Build", { status: "completed" });

  it("counts its steps", () => {
    expect(flowProgress(at([]))).toBe("0 of 3 steps done");
    expect(flowProgress(at([done, agent("UnitTests")]))).toBe("1 of 3 steps done, 1 working");
    expect(flowProgress(flowGraph("Lead", null, [done]).nodes)).toBe(null);
  });

  it("says what a step waits for", () => {
    expect(whyWaiting(plan, at([done]), "b", true)).toBe("Starts soon");
    expect(whyWaiting(plan, at([done]), "c", true)).toBe("After Unit tests");
    expect(whyWaiting(plan, at([]), "a", false)).toBe("Did not run");
  });

  it("says why a step will not run, also when the reason lies further back", () => {
    const chain: FlowPlan = { ...plan, edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }] };
    const nodes = flowGraph("Lead", chain, [agent("Build", { status: "failed" })]).nodes;
    expect(whyWaiting(chain, nodes, "b", true)).toBe("Held back: Build failed");
    expect(whyWaiting(chain, nodes, "c", false)).toBe("Held back: Build failed");
  });
});

it("names the step that stops a plan", () => {
  expect(findProblem({ ...plan, steps: [...plan.steps, { id: "d", name: "Empty", task: " " }] })?.step).toBe("d");
  expect(findProblem({ ...plan, goal: "Build this feature: " })?.goal).toBe(true);
  expect(findProblem(plan)).toBe(null);
});

describe("the picture in a narrow window", () => {
  it("never hides the lead behind a step once its places are kept", () => {
    for (const { plan } of FLOW_TEMPLATES) {
      const turned = downwards(flowGraph("Lead", plan, []).nodes);
      const steps = plan.steps.map((s) => {
        const { x, y } = turned.find((n) => n.id === s.id)!;
        return { ...s, x, y };
      });
      const [lead, ...rest] = flowGraph("Lead", { ...plan, steps }, []).nodes;
      expect(rest.some((n) => Math.abs(n.x - lead.x) < NODE_WIDTH && Math.abs(n.y - lead.y) < NODE_HEIGHT)).toBe(false);
      expect(Math.min(...rest.map((n) => n.y))).toBeGreaterThan(lead.y);
    }
  });
  const nodes = flowGraph("Lead", plan, []).nodes;
  it("runs downwards where that fits better", () => {
    expect(fitsDown(nodes, 360, 700)).toBe(true);
    expect(fitsDown(nodes, 1200, 600)).toBe(false);
  });
  it("keeps the order and never puts one box over another", () => {
    const three = { ...plan, edges: [{ from: "a", to: "c" }, { from: "b", to: "c" }] };
    const turned = downwards(flowGraph("Lead", three, []).nodes);
    for (const a of turned) {
      for (const b of turned) {
        if (a !== b) expect(Math.abs(a.x - b.x) >= NODE_WIDTH || Math.abs(a.y - b.y) >= NODE_HEIGHT).toBe(true);
      }
    }
    const at = (id: string) => turned.find((n) => n.id === id)!;
    expect(at("c").y).toBeGreaterThan(at("a").y);
  });
  it("finds a free place for a new step", () => {
    const at = { x: 0, y: 0 };
    const first = placeAfter(at, [at]);
    const second = placeAfter(at, [at, first]);
    expect(first.y).toBe(0);
    expect(second.y).toBeGreaterThanOrEqual(NODE_HEIGHT);
  });
});

it("tells a run that was stopped or failed from one that got through", () => {
  const first = plan.steps[0];
  const named = (status: Subagent["status"]) => [agent(first.name, { status })];
  expect(runOutcome(plan, named("completed"))).toBe("done");
  expect(runOutcome(plan, named("failed"))).toBe("failed");
  expect(runOutcome(plan, named("aborted"))).toBe("stopped");
  // Without a plan the lead makes up for one agent that did not get there
  expect(runOutcome(null, [agent("A", { status: "aborted" }), agent("B", { status: "completed" })])).toBe("done");
  expect(runOutcome(null, [agent("A", { status: "aborted" })])).toBe("stopped");
  expect(runOutcome(null, [])).toBe("done");
});
