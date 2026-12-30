import type { ChatEntry, FlowPlan, TeamMember } from "../types/omp";
import { EMPTY_FLOW, wouldLoop } from "./flow";

/** What the app adds below the user's words, and does not show. */
const NOTE = "\n\n[Note from Sangi]\n";
const FENCE = "```sangi-plan";
// Line breaks in the texts of a plan are escaped, so only its own end stands at the start of a line
const BLOCK = /```sangi-plan[^\n]*\n([\s\S]*?)\n[ \t]*```/g;

export const withoutNote = (text: string) => text.split(NOTE)[0];
export const noteOf = (text: string) => text.slice(withoutNote(text).length);

/** A plan as the model reads and writes it: steps by their names. */
export function planText(plan: FlowPlan, team: TeamMember[] = []): string {
  const name = (id: string) => plan.steps.find((s) => s.id === id)?.name ?? "";
  return JSON.stringify(
    {
      goal: plan.goal,
      steps: plan.steps.map((s) => {
        const agent = team.find((m) => m.id === s.member)?.name;
        const after = plan.edges.filter((e) => e.to === s.id).map((e) => name(e.from));
        return { name: s.name, task: s.task, ...(after.length && { after }), ...(agent && { agent }) };
      }),
    },
    null,
    2
  );
}

/** The first message of a chat that drafts a plan. */
export function planPrompt(goal: string, plan: FlowPlan, team: TeamMember[] = []): string {
  const names = team.map((m) => `${m.name}${m.role ? ` (${m.role.split("\n")[0]})` : ""}`);
  return [
    goal.trim() + NOTE.trimEnd(),
    "Help the user plan this work, which several agents then carry out. Look at the project where it helps, but change nothing and start no agents.",
    "If something important is open, ask one or two short questions. Otherwise propose a plan right away. Whenever you propose or change the plan, end your answer with all of it in one block like this:",
    `${FENCE}\n{"goal": "…", "steps": [{"name": "Build", "task": "…"}, {"name": "Test", "task": "…", "after": ["Build"]}]}\n\`\`\``,
    [
      "- Sangi draws the block for the user, so do not repeat the steps in your text. One or two sentences on what you chose are enough.",
      "- Use 2 to 7 steps, each with a short name of its own. Steps that do not need each other run at the same time.",
      "- `task` is all its agent is told besides the results of the steps in `after`, so make it complete.",
      names.length
        ? `- \`agent\` may name one of the user's team for a step: ${names.join("; ")}. Leave it out when none fits.`
        : null,
    ]
      .filter(Boolean)
      .join("\n"),
    plan.steps.length ? `The user already has this plan. Start from it:\n${planText(plan, team)}` : null,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** A later message, with the plan if the user changed it by hand since the last draft. */
export const planMessage = (text: string, changed?: string) =>
  text.trim() + (changed ? `${NOTE}The user changed the plan by hand. It now is:\n${changed}` : "");

/** For a task that is started right away, without a plan. */
export const directPrompt = (goal: string) =>
  `${goal.trim()}${NOTE}Split this into parts where that helps, and give each part to its own subagent. ` +
  "Run the parts that do not need each other at the same time. Do it yourself when it is one small thing. When all is done, sum up the result.";

/** The text of an answer without the drawn plan, and whether it had one. */
export function splitAnswer(text: string): { text: string; plan: "none" | "writing" | "done" } {
  const rest = text.replace(BLOCK, "");
  const open = rest.indexOf(FENCE);
  if (open >= 0) return { text: rest.slice(0, open).trim(), plan: "writing" };
  return { text: rest.trim(), plan: rest === text ? "none" : "done" };
}

/** Every plan in a chat, the latest last. */
export const draftsIn = (entries: ChatEntry[]): string[] =>
  entries.flatMap((e) =>
    e.kind === "assistant" ? [...e.text.matchAll(BLOCK)].map((m) => m[1].trim()) : []
  );

const key = (name: unknown) => (typeof name === "string" ? name.trim().toLowerCase() : "");

/** Reads a drafted plan. Steps that keep their name keep the model the user chose for them. */
export function readDraft(raw: string, current: FlowPlan = EMPTY_FLOW, team: TeamMember[] = []): FlowPlan | null {
  try {
    const draft = JSON.parse(raw) as { goal?: unknown; steps?: unknown };
    if (!Array.isArray(draft?.steps)) return null;
    const known = new Map(current.steps.map((s) => [key(s.name), s]));
    const used = new Set<string>();
    const taken = new Set(current.steps.map((s) => s.id));
    const newId = (name: string) => {
      const base = `draft_${name.replace(/[^\p{L}\p{N}]+/gu, "_")}`;
      let id = base;
      for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
      taken.add(id);
      return id;
    };
    const items = (draft.steps as Array<Record<string, unknown> | null>).flatMap((s) => {
      const name = key(s?.name);
      if (!s || !name || used.has(name)) return [];
      used.add(name);
      const old = known.get(name);
      const member = team.find((m) => key(m.name) === key(s.agent))?.id ?? old?.member;
      return [
        {
          after: Array.isArray(s.after) ? s.after.map(key) : [],
          step: {
            id: old?.id ?? newId(name),
            name: (s.name as string).trim(),
            task: typeof s.task === "string" ? s.task.trim() : "",
            ...(member ? { member } : old?.model && { model: old.model }),
          },
        },
      ];
    });
    if (items.length === 0) return null;
    const plan: FlowPlan = {
      goal: typeof draft.goal === "string" && draft.goal.trim() ? draft.goal.trim() : current.goal,
      lead: current.lead,
      steps: items.map((i) => i.step),
      edges: [],
    };
    const ids = new Map(items.map(({ step }) => [key(step.name), step.id]));
    for (const { step, after } of items) {
      for (const from of new Set(after.map((name) => ids.get(name)))) {
        if (from && from !== step.id && !wouldLoop(plan.edges, from, step.id)) {
          plan.edges.push({ from, to: step.id });
        }
      }
    }
    return plan;
  } catch {
    return null;
  }
}
