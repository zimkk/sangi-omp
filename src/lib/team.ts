import type {
  FlowPlan,
  LocalKind,
  ModelInfo,
  ModelPickerRow,
  SessionAgent,
  TeamMember,
} from "../types/omp";
import { PROGRAM_LABELS, needsProgram, programOf } from "./localAgents";
import { preferredModelForProvider, modelSelector, splitSelector } from "./modelPicker";

/** omp cuts longer agent names. */
const MAX_NAME = 32;
/** Agents at once when a team is set up and the user set no limit; omp's own is 32. */
const DEFAULT_PARALLEL = 6;
export const agentLimit = (maxAgents: number) => maxAgents || DEFAULT_PARALLEL;

const text = (value: unknown) => (typeof value === "string" ? value : "");

export function parseTeam(raw: unknown): TeamMember[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((m: Partial<TeamMember> | null) =>
    m && text(m.id)
      ? [
          {
            id: text(m.id),
            name: text(m.name),
            role: text(m.role),
            model: text(m.model),
            thinking: text(m.thinking),
            readOnly: m.readOnly === true,
            instructions: text(m.instructions),
          },
        ]
      : []
  );
}

/** A name omp accepts for an agent: "QA manager" becomes `QaManager`. */
export function agentName(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  const joined = words
    .map((w) => w[0].toUpperCase() + (w === w.toUpperCase() ? w.slice(1).toLowerCase() : w.slice(1)))
    .join("")
    .slice(0, MAX_NAME);
  // omp keeps these two names for itself
  return /^(main|sub)$/i.test(joined) ? `${joined}Agent` : joined;
}

/** One agent name per item, none twice. `fallback` names those with no Latin letters, and goes
 * before a plain number, which omp would rename. */
export function agentNames<T extends { id: string; name: string }>(
  items: T[],
  fallback: string,
  reserved: string[] = []
): Map<string, string> {
  const taken = new Set(reserved.map((n) => n.toLowerCase()));
  return new Map(
    items.map((item, i) => {
      const own = agentName(item.name) || String(i + 1);
      const base = /^\d+$/.test(own) ? `${fallback}${own}`.slice(0, MAX_NAME) : own;
      let name = base;
      for (let n = 2; taken.has(name.toLowerCase()); n++) {
        name = `${base.slice(0, MAX_NAME - String(n).length)}${n}`;
      }
      taken.add(name.toLowerCase());
      return [item.id, name];
    })
  );
}

export const memberNames = (team: TeamMember[]) => agentNames(team, "Teammate");

/** Members omp can start: they have a name and a model. */
export const readyMembers = (team: TeamMember[]) =>
  team.filter((m) => m.name.trim() && splitSelector(m.model));

const VIDEO_STEPS = `Models see still frames of a video, not the video itself, so look closely enough:
1. \`read\` the video file. That gives its length and size, and an overview of six frames.
2. For a closer look, use ffmpeg in \`bash\` to make contact sheets with the time on each frame, about two frames per second for clips under a minute and fewer for long ones, then \`read\` each sheet. Write them to a temporary folder outside the project.
3. \`read\` a path such as \`clip.mp4:0:05\` to see one moment at full size.
4. Check the sound with ffmpeg: that there is a track, how long it is, how loud, and where it is silent.
Report every finding with its timestamp, say how many frames per second you looked at, and say that you measured the sound but did not hear it.`;

/** Antigravity's program plays the file itself to a Gemini model. */
const VIDEO_WATCHING = `You can watch videos and hear their sound. Open the video file itself with your tool for viewing files; do not cut it into still frames first. Watch it from beginning to end and check the picture, every text in it, and the sound, including where the sound stops. Report every finding with its timestamp, and say if there is a part you did not see or hear.`;

/** The preset's way of checking videos depends on where the agent runs, which the user can change. */
const instructionsOf = ({ instructions, model }: Pick<TeamMember, "instructions" | "model">) =>
  // It has other makers' models too, which only see pictures
  (model.startsWith("antigravity-cli/gemini")
    ? instructions.replace(VIDEO_STEPS, VIDEO_WATCHING)
    : instructions.replace(VIDEO_WATCHING, VIDEO_STEPS)
  ).trim();

export interface TeamPreset {
  name: string;
  role: string;
  /** Providers in the order they are tried. */
  providers: string[];
  readOnly: boolean;
  instructions: string;
}

export const TEAM_PRESETS: TeamPreset[] = [
  {
    name: "Coder",
    role: "Writes and edits code.",
    providers: ["anthropic", "openai-codex", "openai", "google"],
    readOnly: false,
    instructions: "",
  },
  {
    name: "QA manager",
    role: "Reviews changes, runs the tests, and decides pass or fail. Does not edit files.",
    providers: ["openai-codex", "openai", "anthropic", "google"],
    readOnly: true,
    instructions:
      "Do not trust what you are told about the change: read the code and run it. End with PASS or FAIL and the reasons.",
  },
  {
    name: "Video checker",
    role: "Checks videos, screenshots, and images.",
    providers: ["antigravity-cli", "google", "openai-codex", "openai", "anthropic"],
    readOnly: true,
    instructions: VIDEO_STEPS,
  },
];

/** A team member from a preset, on the best model of the first provider the user is signed in to. */
export function fromPreset(
  preset: TeamPreset,
  id: string,
  models: ModelInfo[],
  rows: ModelPickerRow[],
  recentCount: number
): TeamMember {
  const { providers, ...rest } = preset;
  const provider = providers.find((p) => models.some((m) => m.provider === p));
  const offered = models.filter((m) => m.provider === provider);
  // Antigravity has other makers' models too, which its video checks do not need
  const listed = offered.find((m) => m.id.startsWith("gemini")) ?? offered.at(0);
  // Someone with other providers only gets the model that omp ranks first of those
  const best = [...rows.slice(recentCount), ...models].find((m) => m.provider !== "antigravity-cli");
  const model =
    (provider && provider !== "antigravity-cli" && preferredModelForProvider(provider, rows, recentCount)) ||
    (listed ? modelSelector(listed) : best ? modelSelector(best) : "");
  return { ...rest, id, model, thinking: "", instructions: instructionsOf({ ...rest, model }) };
}

const yaml = (value: string) => JSON.stringify(value.replace(/\s+/g, " ").trim());

/** Tells an agent who it is and how to work. */
export function introduce(
  name: string,
  member: Pick<TeamMember, "role" | "readOnly" | "instructions" | "model">
): string {
  return [
    `You are ${name}, one agent in a team. ${member.role.trim()}`.trim(),
    member.readOnly && "Do not change the project's files, not through commands either.",
    instructionsOf(member),
    "The lead sees only your final message. Say what you did, what you found, and what is still open.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

function agentFile(
  member: TeamMember,
  name: string,
  nested: boolean,
  thinking: string | undefined
): SessionAgent {
  const role = member.role.trim() || "Helps with whatever the lead needs.";
  const head = [
    `name: ${yaml(name)}`,
    `description: ${yaml(role)}`,
    `model: ${yaml(member.model)}`,
    thinking && `thinking-level: ${yaml(thinking)}`,
    member.readOnly && "tools: read, grep, glob, bash",
    // Not for one that may not edit: the agents it starts could
    nested && !member.readOnly && 'spawns: "*"',
  ].filter(Boolean);
  return { name, content: `---\n${head.join("\n")}\n---\n\n${introduce(name, { ...member, role })}\n` };
}

function briefing(team: TeamMember[], names: Map<string, string>, installed: LocalKind[]): string {
  const members = team.map((m) => {
    const role = m.role.replace(/\s+/g, " ").trim() || "general help";
    return needsProgram(m.model)
      ? `- ${names.get(m.id)}, start with \`local_agent\`, model \`${m.model}\`: ${role}`
      : `- ${names.get(m.id)}, model \`${m.model}\`: ${role}`;
  });
  const local = team.some((m) => needsProgram(m.model));
  const backups = team.flatMap((m) => {
    const kind = programOf(m.model);
    return kind && installed.includes(kind) && !needsProgram(m.model)
      ? [`${names.get(m.id)} (${PROGRAM_LABELS[kind]})`]
      : [];
  });
  const failing =
    backups.length > 0
      ? `If \`task\` cannot start a teammate, or it ends with an error of omp or of its provider, such as a refused sign-in or a used-up limit, start the same teammate again with \`local_agent\`, which runs it in its provider's own program. Set \`agent\` to its name and \`replaces\` to the ID of the one that failed, or its name if it never started. This works for ${backups.join(", ")}. Say in your final answer that you did. If that fails too, or for any other teammate, tell the user which one and why. Do not use another model in its place.`
      : "If a teammate cannot start or fails, tell the user which one and why. Do not use another model in its place.";
  const rules = [
    "Give work to the teammate whose strength fits it, even when it is only one job. You plan, coordinate, make tiny fixes, and write the final answer.",
    `Use the \`task\` tool${local ? ", except for teammates marked `local_agent`" : ""}. In every \`tasks[]\` item set \`agent\` to the teammate's name, \`model\` to the exact model string above (omp may report it back with an effort added, such as \`:low\`; it is the same model), and \`name\` to the teammate's name, with a word added when you start a second copy, such as ${names.get(team[0].id)}Api.`,
    local &&
      "Start a teammate marked `local_agent` with that tool, one call each, with `agent` and `name` set to its name. It runs in its provider's own program, which omp cannot do for it.",
    "Put independent jobs in one call, or in calls right after each other: teammates on different models work at the same time. Start a job that needs another's result, such as a review, only after that result has arrived.",
    "Teammates cannot see this chat. Give each one the full paths of the files involved, what to do, what not to touch, and what to report. Never let two of them edit the same file at once.",
    "Results come to you by themselves. If nothing is left for you to do, end your turn with one line on who is working on what. Never state a result you have not received.",
    `For follow-up work, message the same teammate with \`write\` to \`agent://<id>\` instead of starting a new one${local || backups.length > 0 ? ", or with `local_agent_message` when it was started with `local_agent`" : ""}.`,
    `${failing} A teammate that was cancelled was stopped by the user: do not resume or replace it, and say that it was stopped.`,
    "When all results are in, check them, then give the final answer and say who did what.",
  ].filter(Boolean);
  return `# Your team

The user set up this team and asks you to use it. You are the lead. This overrides any other instruction against using subagents, against handing over a single job, or to leave out \`model\`.

${members.join("\n")}

${rules.map((rule, i) => `${i + 1}. ${rule}`).join("\n")}
`;
}

/** Everything omp needs to know about a session's team. `thinking` is the lead's effort. */
export function teamFiles(
  team: TeamMember[],
  {
    nested = false,
    thinking,
    installed = [],
  }: { nested?: boolean; thinking?: string; installed?: LocalKind[] } = {}
): { agents: SessionAgent[]; brief?: string } {
  const members = readyMembers(team);
  if (members.length === 0) return { agents: [] };
  const names = memberNames(members);
  // omp limits agents to the lead's effort, except when one of them has its own
  const ownEffort = members.some((m) => m.thinking);
  return {
    agents: members
      .filter((m) => !needsProgram(m.model))
      .map((m) =>
        agentFile(m, names.get(m.id)!, nested, m.thinking || (ownEffort ? thinking : undefined))
      ),
    brief: briefing(members, names, installed),
  };
}

/**
 * omp settings for one session. omp accepts a model for a subagent only when a role in the
 * user's settings names it, and has no agents at all when their number of levels is 0.
 */
export function sessionOverlay({
  team = [],
  models,
  maxAgents = 0,
  nested = false,
  memory = false,
}: {
  team?: TeamMember[];
  /** Further models for a plan's agents. Empty for a plan that leaves the choice to omp. */
  models?: string[];
  maxAgents?: number;
  nested?: boolean;
  memory?: boolean;
}): string | undefined {
  const members = readyMembers(team);
  const names = memberNames(members);
  const extra = [...new Set(models ?? [])].filter(
    (m) => splitSelector(m) && !needsProgram(m) && !members.some((t) => t.model === m)
  );
  const orchestrates = members.length > 0 || models !== undefined;
  const limit = orchestrates ? agentLimit(maxAgents) : maxAgents;
  const task = {
    ...(orchestrates
      ? {
          perCallModel: "on",
          maxRecursionDepth: nested ? 2 : 1,
          // Some models are told by omp to delegate only when asked
          eager: "preferred",
        }
      : {}),
    ...(members.some((m) => m.thinking) ? { capEffortAtParent: false } : {}),
    ...(limit > 0 ? { maxConcurrency: limit } : {}),
  };
  const overlay = {
    ...(Object.keys(task).length > 0 ? { task } : {}),
    ...(orchestrates
      ? {
          modelRoles: Object.fromEntries([
            ...members
              .filter((m) => !needsProgram(m.model))
              .map((m) => [`team-${names.get(m.id)!.toLowerCase()}`, m.model]),
            ...extra.map((m, i) => [`team-model-${i + 1}`, m]),
          ]),
        }
      : {}),
    ...(memory
      ? {
          memory: { backend: "local" },
          // omp would also summarise old sessions at every start, on the user's tokens
          memories: { maxRolloutsPerStartup: 0 },
          autolearn: { enabled: true },
        }
      : {}),
  };
  return Object.keys(overlay).length > 0 ? JSON.stringify(overlay) : undefined;
}

/** What is wrong with a team, for the user; nothing when it can start. `available` are the models
 * agents can be given, once they are known. */
export function teamProblems(team: TeamMember[], available: ModelInfo[]): Map<string, string> {
  const problems = new Map<string, string>();
  const offered = new Set(available.map(modelSelector));
  for (const m of team) {
    if (!m.name.trim()) problems.set(m.id, "Give this agent a name.");
    else if (!splitSelector(m.model)) problems.set(m.id, "Pick a model for this agent.");
    else if (offered.size > 0 && !offered.has(m.model)) {
      problems.set(
        m.id,
        needsProgram(m.model)
          ? "Needs Google's Antigravity program (agy) on this computer, signed in and with this model."
          : "Not signed in to this model's provider."
      );
    }
  }
  return problems;
}

/** Models a plan's steps name themselves, rather than through a team member. */
export function flowModels(plan: FlowPlan): string[] {
  return [...new Set(plan.steps.flatMap((s) => (!s.member && s.model ? [s.model] : [])))];
}
