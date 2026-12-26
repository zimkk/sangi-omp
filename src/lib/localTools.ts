import type { LocalKind, ModelInfo, Subagent, TeamMember } from "../types/omp";
import { PROGRAM_LABELS, localId, needsProgram, programOf, type LocalJob } from "./localAgents";
import { modelSelector, splitSelector } from "./modelPicker";
import { agentName, introduce, memberNames, readyMembers } from "./team";

/** What the app knows about one of the providers' programs on this computer. */
export interface LocalProgram {
  kind: LocalKind;
  installed: boolean;
  signedIn: boolean;
  /** Only Antigravity lists them. Each effort of a model is listed on its own. */
  models: Array<{ id: string; name: string }>;
}

const EFFORT = /-(low|medium|high|xhigh)$/;

/** Antigravity's models, one entry each instead of one per effort. */
export function antigravityModels(programs: LocalProgram[]): ModelInfo[] {
  const agy = programs.find((p) => p.kind === "agy" && p.signedIn);
  const models = new Map<string, ModelInfo>();
  for (const { id, name } of agy?.models ?? []) {
    const base = id.replace(EFFORT, "");
    if (models.has(base)) continue;
    const label = base === id ? name : name.replace(/\s*\([^()]*\)$/, "");
    models.set(base, { provider: "antigravity-cli", id: base, name: label } as ModelInfo);
  }
  return [...models.values()];
}

/** What Antigravity can do here, for its card under the accounts. */
export function antigravityStatus(programs: LocalProgram[]): { ready: boolean; text: string } {
  const agy = programs.find((p) => p.kind === "agy");
  if (!agy?.installed)
    return {
      ready: false,
      text: "Install Google's Antigravity CLI (agy) and sign in to it to give your agents Gemini models.",
    };
  if (!agy.signedIn)
    return { ready: false, text: "Installed, but not signed in. Run agy in a terminal once, then scan again." };
  const count = antigravityModels(programs).length;
  return {
    ready: true,
    text: `${count} ${count === 1 ? "model" : "models"} for the agents of your team, run in Google's own program. Not for the lead: Google does not allow this sign-in there.`,
  };
}

/** Models an agent can be given: omp's, and Antigravity's as its own program offers them. */
export const agentModels = (available: ModelInfo[], programs: LocalProgram[]): ModelInfo[] => [
  ...available.filter((m) => !needsProgram(modelSelector(m))),
  ...antigravityModels(programs),
];

const text = (description: string) => ({ type: "string", description });

/** The tools a session's lead gets for agents that run outside of omp. */
export function localTools(installed: LocalKind[]) {
  if (installed.length === 0) return [];
  const providers: Record<LocalKind, string> = {
    agy: "`antigravity-cli/…` for Gemini and the other Antigravity models",
    claude: "`anthropic/…`",
    codex: "`openai-codex/…`",
  };
  return [
    {
      name: "local_agent",
      label: "Agent",
      loadMode: "essential",
      description: `Starts an agent in its provider's own program on this computer (${installed.map((k) => PROGRAM_LABELS[k]).join(", ")}) instead of in omp. Use it for teammates that are marked for it, when the user asks for one of these programs or for Antigravity's Gemini, and when \`task\` could not run an agent because of omp or its provider. The agent works on its own with its own tools and cannot see this chat. The call returns at once; the report arrives later as a message, so end your turn when nothing else is left to do and do not wait or poll.`,
      parameters: {
        type: "object",
        properties: {
          name: text("Short name for the agent, such as VideoChecker."),
          task: text("The whole assignment: full paths, what to do, what not to touch, what to report."),
          agent: text("The teammate that does it, by name. It brings its own model and instructions."),
          model: text(
            `"provider/model" when no teammate is named: ${installed.map((k) => providers[k]).join(", ")}.`
          ),
          read_only: { type: "boolean", description: "Whether it must not change files." },
          replaces: text("ID of the agent this one takes over from because `task` could not run it, or its name if it never started."),
        },
        required: ["name", "task"],
      },
    },
    {
      name: "local_agent_message",
      label: "Message an agent",
      loadMode: "essential",
      description:
        "Sends a message to an agent started with `local_agent`. One that is working reads it right away; one that has finished goes on with it and reports again.",
      parameters: {
        type: "object",
        properties: { id: text("The agent's ID."), message: text("What to tell it.") },
        required: ["id", "message"],
      },
    },
    {
      name: "local_agent_stop",
      label: "Stop an agent",
      loadMode: "essential",
      description: "Stops an agent started with `local_agent`.",
      parameters: {
        type: "object",
        properties: { id: text("The agent's ID.") },
        required: ["id"],
      },
    },
  ];
}

const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export interface LocalContext {
  team: TeamMember[];
  installed: LocalKind[];
  /** What each said about its sign-in and models, if it was asked. */
  programs: LocalProgram[];
  agents: Subagent[];
  /** The lead's effort, for agents without one of their own. */
  thinking?: string;
}

/** The agent a `local_agent` call asks for. What it throws is written for the lead. */
export function localJob(args: Record<string, unknown>, ctx: LocalContext): LocalJob {
  const task = str(args.task);
  if (!task) throw new Error("`task` is empty. Say what the agent should do.");
  const members = readyMembers(ctx.team);
  const names = memberNames(members);
  const called = (name: string) =>
    members.find((m) => names.get(m.id)!.toLowerCase() === agentName(name).toLowerCase());
  const wanted = str(args.agent);
  const member = wanted ? called(wanted) : str(args.model) ? undefined : called(str(args.name));
  if (wanted && !member) {
    throw new Error(
      `There is no teammate called ${wanted}. ${members.length > 0 ? `The team: ${[...names.values()].join(", ")}.` : "No team is set up: name a `model` instead."}`
    );
  }
  let model = member?.model ?? str(args.model);
  if (!model) throw new Error("Name a teammate in `agent`, or a model in `model`.");

  const offered = antigravityModels(ctx.programs);
  if (!splitSelector(model) && offered.some((m) => m.id === model)) model = `antigravity-cli/${model}`;
  const kind = programOf(model);
  const usable = ctx.installed.map((k) => PROGRAM_LABELS[k]).join(", ") || "none";
  if (!kind) throw new Error(`No program on this computer runs ${model}. Installed: ${usable}.`);
  if (!ctx.installed.includes(kind)) {
    throw new Error(`${PROGRAM_LABELS[kind]}, which would run ${model}, is not installed here. Installed: ${usable}.`);
  }
  if (ctx.programs.find((p) => p.kind === kind)?.signedIn === false) {
    throw new Error(
      `${PROGRAM_LABELS[kind]}, which would run ${model}, is installed but not signed in, or it cannot be reached. Ask the user to run \`${kind}\` once in a terminal and sign in to it.`
    );
  }
  if (kind === "agy") {
    // The same model under one of Google's other providers
    const id = splitSelector(model)!.id.replace(EFFORT, "");
    if (offered.length > 0 && !offered.some((m) => m.id === id)) {
      throw new Error(`Antigravity does not offer ${id}. It has: ${offered.map((m) => m.id).join(", ")}.`);
    }
    model = `antigravity-cli/${id}`;
  }

  const base = agentName(str(args.name)) || (member && names.get(member.id)) || "Agent";
  const id = localId(base, ctx.agents.map((a) => a.id));
  const failed = str(args.replaces);
  const replaces = ctx.agents.find((a) => a.id.toLowerCase() === failed.toLowerCase());
  if (replaces?.status === "aborted") {
    throw new Error(
      `${replaces.id} was stopped by the user, or cut off when its session ended. Start it again only if the user has asked for that since, and then leave out \`replaces\`.`
    );
  }
  const readOnly = member?.readOnly === true || args.read_only === true;
  return {
    id,
    model,
    kind,
    readOnly,
    task,
    effort: member?.thinking || ctx.thinking || undefined,
    replaces: replaces?.id ?? (failed || undefined),
    intro: introduce(base, { role: "", instructions: "", ...member, readOnly, model }),
  };
}
