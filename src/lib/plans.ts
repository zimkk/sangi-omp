import type { FlowPlan, SessionTab, TeamMember } from "../types/omp";
import { NO_HISTORY, noteChange, parseFlow, type PlanHistory } from "./flow";
import { getKept, setKept } from "./kept";
import { draftsIn, planMessage, planPrompt, planText, readDraft, withoutNote } from "./planChat";
import { projectKey } from "./projects";

const STORAGE_FLOWS = "sangi_omp_flows_v1";

function readAll(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_FLOWS) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

/** The plan of a project. It was once saved for each folder, so that of the session counts as well. */
export function readPlan(project: string, folder = project): FlowPlan {
  const all = readAll();
  return parseFlow(JSON.stringify(all[projectKey(project)] ?? all[project] ?? all[folder] ?? null));
}

export const savePlan = (project: string, plan: FlowPlan) =>
  localStorage.setItem(STORAGE_FLOWS, JSON.stringify({ ...readAll(), [projectKey(project)]: plan }));

/** The draft that was last put into a project's plan, so that it is put there once. */
const STORAGE_DRAFT = "sangi_plan_drafts_v1";
function readDrafts(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_DRAFT) ?? "{}") ?? {};
  } catch {
    return {};
  }
}
export const readSeenDraft = (project: string) => readDrafts()[projectKey(project)];
export const saveSeenDraft = (project: string, draft: string) =>
  localStorage.setItem(STORAGE_DRAFT, JSON.stringify({ ...readDrafts(), [projectKey(project)]: draft }));

export const historyKey = (project: string) => `plan-history ${projectKey(project)}`;

/** Puts another plan into the designer of a project. Undo there brings back the one it had. */
export function replacePlan(project: string, folder: string, plan: FlowPlan) {
  const history = getKept<PlanHistory>(historyKey(project)) ?? NO_HISTORY;
  setKept(historyKey(project), noteChange({ ...history, last: undefined }, readPlan(project, folder), "replace", 0));
  savePlan(project, plan);
}

/** The plan as the chat that writes it last knew it. */
export const knownKey = (project: string) => `plan-known ${projectKey(project)}`;

/** The latest plan in a chat, and a name for it that `readSeenDraft` remembers. */
export function latestDraft(tab: SessionTab | undefined): { text: string; count: number; id: string } | null {
  const drafts = draftsIn(tab?.entries ?? []);
  const text = drafts.at(-1);
  return text === undefined ? null : { text, count: drafts.length, id: `${tab!.id} ${drafts.length} ${text}` };
}

/** A message to the chat that writes a plan, which hears of what the user changed by hand. */
export function withPlan(tab: SessionTab, text: string, team: TeamMember[]): string {
  // The message that starts the chat has it already
  if (withoutNote(text) !== text) return text;
  const project = tab.planFor!;
  const plan = readPlan(project);
  const now = planText(plan, team);
  // After going back to before the first message the chat knows nothing of its work
  if (!tab.entries.some((e) => e.kind === "user" && !e.local)) {
    setKept(knownKey(project), now);
    return planPrompt(text, plan, team);
  }
  const last = latestDraft(tab);
  // Not in the designer yet, so the saved plan is older than the chat's, not newer
  if (last && readSeenDraft(project) !== last.id) return planMessage(text);
  const draft = last && readDraft(last.text, plan, team);
  setKept(knownKey(project), now);
  const known = draft ? planText(draft, team) === now : plan.steps.length === 0;
  return planMessage(text, known ? undefined : now);
}
