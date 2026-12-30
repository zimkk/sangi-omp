import type { FlowPlan, FlowStep, Subagent, TeamMember } from "../types/omp";
import { isRunning } from "./subagents";
import { agentTitle, needsProgram } from "./localAgents";
import { agentNames, memberNames, readyMembers } from "./team";
import { isMacPlatform } from "./platform";

export const NODE_WIDTH = 216;
export const NODE_HEIGHT = 92;
const COLUMN = NODE_WIDTH + 84;
const ROW = NODE_HEIGHT + 28;

export const EMPTY_FLOW: FlowPlan = { goal: "", steps: [], edges: [] };

export type FlowStatus = "lead" | "waiting" | "running" | "completed" | "failed" | "stopped";

export interface FlowNode {
  id: string;
  title: string;
  status: FlowStatus;
  x: number;
  y: number;
  step?: FlowStep;
  agent?: Subagent;
}

export interface FlowLink {
  from: string;
  to: string;
}

export const LEAD_ID = "lead";

export function parseFlow(raw: string | null): FlowPlan {
  try {
    const saved = JSON.parse(raw ?? "null") as Partial<FlowPlan> | null;
    const steps = (Array.isArray(saved?.steps) ? saved.steps : []).filter(
      (s) => typeof s?.id === "string" && typeof s.name === "string" && typeof s.task === "string"
    );
    const ids = new Set(steps.map((s) => s.id));
    const edges = (Array.isArray(saved?.edges) ? saved.edges : []).filter(
      (e) => ids.has(e?.from) && ids.has(e?.to)
    );
    const lead = typeof saved?.lead === "string" ? saved.lead : undefined;
    return { goal: typeof saved?.goal === "string" ? saved.goal : "", lead, steps, edges };
  } catch {
    return EMPTY_FLOW;
  }
}

/** Whether `to` running after `from` would make steps wait for each other. */
export function wouldLoop(edges: FlowLink[], from: string, to: string): boolean {
  const queue = [to];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const at = queue.pop()!;
    if (at === from) return true;
    if (seen.has(at)) continue;
    seen.add(at);
    queue.push(...edges.filter((e) => e.from === at).map((e) => e.to));
  }
  return false;
}

/** Adds or removes "`to` runs after `from`". A link that would loop changes nothing. */
export function toggleLink(plan: FlowPlan, from: string, to: string): FlowPlan {
  const without = plan.edges.filter((e) => e.from !== from || e.to !== to);
  if (without.length < plan.edges.length) return { ...plan, edges: without };
  return wouldLoop(plan.edges, from, to) ? plan : { ...plan, edges: [...plan.edges, { from, to }] };
}

export function patchStep(plan: FlowPlan, id: string, patch: Partial<FlowStep>): FlowPlan {
  return { ...plan, steps: plan.steps.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
}

export function removeStep(plan: FlowPlan, id: string): FlowPlan {
  return {
    ...plan,
    steps: plan.steps.filter((s) => s.id !== id),
    edges: plan.edges.filter((e) => e.from !== id && e.to !== id),
  };
}

/** A name no other step has: agents are matched to steps by it. */
export function freeName(plan: FlowPlan, base: string): string {
  const taken = new Set(plan.steps.map((s) => nameKey(s.name)));
  let name = base;
  for (let n = 2; taken.has(nameKey(name)); n++) name = `${base} ${n}`;
  return name;
}

export function addStep(plan: FlowPlan, id: string, step: Partial<FlowStep> = {}): FlowPlan {
  const { name = "New step", task = "", ...rest } = step;
  return { ...plan, steps: [...plan.steps, { ...rest, id, task, name: freeName(plan, name) }] };
}

/**
 * Whether the wheel zooms the canvas, as a mouse's does, or moves it, as two fingers do. On a Mac
 * the two cannot be told apart, so there only ⌘ or Ctrl zooms.
 */
export function wheelZooms(
  e: Pick<WheelEvent, "ctrlKey" | "metaKey" | "deltaMode" | "deltaX" | "deltaY"> & { wheelDeltaY?: number },
  mac = isMacPlatform()
): boolean {
  // Chromium reports a pinch as a wheel with Ctrl held
  if (e.ctrlKey || e.metaKey) return true;
  if (mac || e.deltaX !== 0 || e.deltaY === 0) return false;
  // Every notch of a wheel counts 120, at any zoom of the interface
  return e.deltaMode !== 0 || (!!e.wheelDeltaY && e.wheelDeltaY % 120 === 0);
}

/** How many steps have to finish before each one, counted along the longest path. */
export function stepDepths(plan: FlowPlan): Map<string, number> {
  const depths = new Map<string, number>();
  const depthOf = (id: string, trail: Set<string>): number => {
    const known = depths.get(id);
    if (known !== undefined) return known;
    if (trail.has(id)) return 0;
    const before = plan.edges.filter((e) => e.to === id);
    const next = new Set(trail).add(id);
    const depth = before.length ? 1 + Math.max(...before.map((e) => depthOf(e.from, next))) : 0;
    depths.set(id, depth);
    return depth;
  };
  for (const step of plan.steps) depthOf(step.id, new Set());
  return depths;
}

/** What stops a plan from running, in words for the user. */
export function flowProblem(plan: FlowPlan, team: TeamMember[] = []): string | null {
  if (plan.steps.length === 0) return "Add a step first.";
  // Templates leave the end of the goal to the user
  if (plan.goal.trim().endsWith(":")) return `Finish the goal: “${plan.goal.trim()}” …`;
  const blank = plan.steps.find((s) => !s.name.trim() || !s.task.trim());
  if (blank) return `Say what “${blank.name.trim() || "the unnamed step"}” should do.`;
  const ready = readyMembers(team);
  const orphan = plan.steps.find((s) => s.member && !ready.some((m) => m.id === s.member));
  if (orphan) return `The agent of “${orphan.name.trim()}” is no longer ready in your team. Pick another.`;
  if (plan.steps.some((s) => needsProgram(ready.find((m) => m.id === s.member)?.model ?? s.model ?? ""))) {
    return "Choose an OMP model for each step.";
  }
  const names = plan.steps.map((s) => nameKey(s.name));
  const twice = plan.steps.find((s, i) => names.indexOf(nameKey(s.name)) !== i);
  return twice ? `Two steps are called “${twice.name}”. Give each its own name.` : null;
}

/** A local-only plan does not use the engine's task tool. */
export function needsTaskTool(plan: FlowPlan, team: TeamMember[]): boolean {
  const members = readyMembers(team);
  return plan.steps.some((step) => {
    const model = members.find((m) => m.id === step.member)?.model ?? step.model;
    return !model || !needsProgram(model);
  });
}

export const BLOCKED_FLOW = "Subagents are unavailable in this session. Use New task on the board for a single agent.";

/** The agent name of each step, which is how its agent is found again. */
const stepNames = (plan: FlowPlan) => agentNames(plan.steps, "Step");

function describeStep(plan: FlowPlan, step: FlowStep, team: TeamMember[]): string {
  const after = plan.edges
    .filter((e) => e.to === step.id)
    .map((e) => plan.steps.find((s) => s.id === e.from)?.name)
    .filter(Boolean);
  const members = readyMembers(team);
  const member = members.find((m) => m.id === step.member);
  const model = member?.model ?? step.model;
  return [
    `### ${step.name.trim()}`,
    `- \`name\`: ${stepNames(plan).get(step.id)}`,
    member ? `- \`agent\`: ${memberNames(members).get(member.id)}` : null,
    model ? `- \`model\`: ${model}` : null,
    model && needsProgram(model) ? "- Start it with `local_agent` instead of `task`" : null,
    `- Runs after: ${after.length ? after.join(", ") : "nothing, start right away"}`,
    `- Task: ${step.task.trim()}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** The message that has the lead agent run a plan. */
export function flowPrompt(plan: FlowPlan, team: TeamMember[] = []): string {
  const order = stepDepths(plan);
  const steps = [...plan.steps].sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  return [
    plan.goal.trim() || null,
    "Carry out the plan below by delegating each step to its own subagent with the `task` tool.",
    [
      "- Start one subagent per step. Set `name`, and `agent` and `model` where the step has them, exactly as written.",
      "- Start steps that are ready at the same time in one call. Start a step as soon as everything it runs after has finished, and pass those results on to it.",
      "- If a step fails, say so and do not start the steps that run after it.",
      "- When all steps are done, sum up the result.",
    ].join("\n"),
    ...steps.map((s) => describeStep(plan, s, team)),
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The message that adds one step to a plan that is already running. */
export function addedStepPrompt(plan: FlowPlan, step: FlowStep, team: TeamMember[] = []): string {
  return `The plan has one more step. Run it the same way as the others.\n\n${describeStep(plan, step, team)}`;
}

/** Names compare by letters and digits only. */
const nameKey = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Whether the lead started an agent under this name. omp adds a number when a name is used again,
 * and puts the parent's ID before that of an agent's own helper. */
const hasName = (agent: Subagent, name: string) =>
  agentTitle(agent).replace(/-\d+$/, "").toLowerCase() === name.toLowerCase();

function agentStatus(agent: Subagent): FlowStatus {
  if (isRunning(agent)) return "running";
  if (agent.status === "completed") return "completed";
  return agent.status === "failed" ? "failed" : "stopped";
}

/** The agent that started this one: omp names a nested agent `Parent.Child`. */
function parentOf(agent: Subagent, all: Subagent[]): Subagent | undefined {
  const dot = agent.id.lastIndexOf(".");
  return dot > 0 ? all.find((a) => a.id === agent.id.slice(0, dot)) : undefined;
}

/** The picture of a session: its lead agent, the steps of its plan, and every agent it started. */
export function flowGraph(
  title: string,
  plan: FlowPlan | null,
  agents: Subagent[],
  moved: Record<string, { x: number; y: number }> = {}
): { nodes: FlowNode[]; links: FlowLink[] } {
  const steps = plan?.steps ?? [];
  const taken = new Set<string>();
  const nodeOfAgent = new Map<string, string>();
  // Where the user put things comes first: the rest is laid out around it
  const spots = [
    ...Object.values(moved),
    ...steps.flatMap(({ id, x, y }) =>
      !moved[id] && x !== undefined && y !== undefined ? [{ x, y }] : []
    ),
  ];
  const place = (id: string, column: number, own?: { x?: number; y?: number }) => {
    const x = moved[id]?.x ?? own?.x;
    const y = moved[id]?.y ?? own?.y;
    if (x !== undefined && y !== undefined) return { x, y };
    const at = { x: column * COLUMN, y: 0 };
    while (spots.some((s) => Math.abs(s.x - at.x) < NODE_WIDTH && Math.abs(s.y - at.y) < NODE_HEIGHT)) {
      at.y += ROW;
    }
    spots.push(at);
    return at;
  };

  const depths = plan ? stepDepths(plan) : new Map<string, number>();
  const names = plan ? stepNames(plan) : new Map<string, string>();
  const stepNodes = steps.map((step): FlowNode => {
    // A step that ran again shows its latest agent
    const runs = agents
      .filter((a) => !taken.has(a.id) && hasName(a, names.get(step.id)!))
      .sort((a, b) => b.startedAt - a.startedAt);
    const agent = runs.at(0);
    for (const run of runs) {
      taken.add(run.id);
      nodeOfAgent.set(run.id, step.id);
    }
    return {
      id: step.id,
      title: step.name,
      status: agent ? agentStatus(agent) : "waiting",
      step,
      agent,
      ...place(step.id, 1 + (depths.get(step.id) ?? 0), step),
    };
  });

  const links: FlowLink[] = steps
    .filter((s) => !plan!.edges.some((e) => e.to === s.id))
    .map((s) => ({ from: LEAD_ID, to: s.id }));
  links.push(...(plan?.edges ?? []));

  const others = agents.filter((a) => !taken.has(a.id));
  for (const agent of others) nodeOfAgent.set(agent.id, `agent:${agent.id}`);
  const columns = new Map(stepNodes.map((n) => [n.id, 1 + (depths.get(n.id) ?? 0)]));
  const agentNodes = [...others]
    .sort((a, b) => a.id.split(".").length - b.id.split(".").length || a.startedAt - b.startedAt)
    .map((agent): FlowNode => {
      const id = `agent:${agent.id}`;
      const parent = parentOf(agent, agents);
      const from = (parent && nodeOfAgent.get(parent.id)) || LEAD_ID;
      const column = (columns.get(from) ?? 0) + 1;
      columns.set(id, column);
      links.push({ from, to: id });
      return {
        id,
        title: agentTitle(agent),
        status: agentStatus(agent),
        agent,
        ...place(id, column),
      };
    });

  // The lead sits level with the middle of the first column
  const first = [...stepNodes, ...agentNodes].filter((n) => columns.get(n.id) === 1).map((n) => n.y);
  const middle = first.length ? (Math.min(...first) + Math.max(...first)) / 2 : 0;
  const lead: FlowNode = {
    id: LEAD_ID,
    title,
    status: "lead",
    x: moved[LEAD_ID]?.x ?? 0,
    y: moved[LEAD_ID]?.y ?? middle,
  };
  return { nodes: [lead, ...stepNodes, ...agentNodes], links };
}

const template = (
  goal: string,
  steps: Array<[id: string, name: string, task: string, after?: string[]]>
): FlowPlan => ({
  goal,
  steps: steps.map(([id, name, task]) => ({ id, name, task })),
  edges: steps.flatMap(([to, , , after]) => (after ?? []).map((from) => ({ from, to }))),
});

export const FLOW_TEMPLATES: Array<{ name: string; plan: FlowPlan }> = [
  {
    name: "Build, test, review",
    plan: template("Build this feature: ", [
      ["t-plan", "Plan", "Read the code involved and write a short plan: which files change, and how."],
      ["t-build", "Build", "Make the change, following the plan.", ["t-plan"]],
      ["t-test", "Test", "Write tests for the change and run them. Report anything that fails.", ["t-build"]],
      ["t-review", "Review", "Review the change for bugs and unclear code. Do not edit files.", ["t-build"]],
    ]),
  },
  {
    name: "Three-way review",
    plan: template("Review the uncommitted changes in this repository.", [
      ["t-bugs", "Bugs", "Look for logic errors, missed cases, and broken behavior. Do not edit files."],
      ["t-security", "Security", "Look for injection, leaked secrets, and unsafe input. Do not edit files."],
      ["t-speed", "Performance", "Look for slow queries, repeated work, and leaks. Do not edit files."],
      ["t-report", "Report", "Merge the findings, drop duplicates, and rank them by severity.", ["t-bugs", "t-security", "t-speed"]],
    ]),
  },
  {
    name: "Research",
    plan: template("Find out: ", [
      ["t-code", "Code", "Find what this codebase already does about the question."],
      ["t-docs", "Docs", "Find what the official documentation says about the question."],
      ["t-answer", "Answer", "Combine both into one recommendation, with sources.", ["t-code", "t-docs"]],
    ]),
  },
];
