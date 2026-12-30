import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, GitBranch, Loader2, MessagesSquare, Pencil, Play, Plus, Redo2, Square, Trash2, Undo2 } from "lucide-react";
import { useApp } from "../store/useAppStore";
import {
  BLOCKED_FLOW,
  needsTaskTool,
  EMPTY_FLOW,
  FLOW_TEMPLATES,
  LEAD_ID,
  NO_HISTORY,
  addStep,
  addedStepPrompt,
  applyTemplate,
  findProblem,
  flowGraph,
  flowProblem,
  flowProgress,
  flowPrompt,
  noteChange,
  patchStep,
  placeAfter,
  removeStep,
  retryPrompt,
  stepHistory,
  toggleLink,
  whyWaiting,
  wouldLoop,
  type FlowNode,
  type PlanHistory,
} from "../lib/flow";
import { agentsBlocked, isBusy, sessionStage } from "../lib/orchestration";
import { groupOpenTabs, runFolder, shortNames } from "../lib/openProjects";
import { planPrompt, planText, readDraft } from "../lib/planChat";
import { historyKey, knownKey, latestDraft, readPlan, readSeenDraft, replacePlan, savePlan, saveSeenDraft } from "../lib/plans";
import { projectKey } from "../lib/projects";
import { isMod } from "../lib/input";
import { getKept, setKept, useKept } from "../lib/kept";
import { shortcut } from "../lib/platform";
import { isRunning } from "../lib/subagents";
import { readyMembers } from "../lib/team";
import { useEscape } from "../lib/useEscape";
import type { FlowPlan, FlowStep, SessionTab, TeamMember } from "../types/omp";
import { AgentRow, ModelSelect, StatusCube, modelBadge, sessionStatus, useNow } from "./AgentsPanel";
import { ExtensionUiCard } from "./ExtensionUiCard";
import { Menu, MenuHeading, MenuItem } from "./Popover";
import { PlanChat } from "./PlanChat";
import { RunOptions } from "./RunOptions";
import { CANVAS_BUTTON, FlowCanvas, type NodeLine } from "./FlowCanvas";
import { LinkedText } from "./WebLink";

const FIELD =
  "w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]";
const GHOST =
  "inline-flex shrink-0 items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-body text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40";
const PRIMARY =
  "inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-3 py-1 text-body font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-40";

const newId = () => `step_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

/** A tab can go on to another session, whose picture is another one. */
const sessionKey = (tab: SessionTab) => tab.mcpId ?? tab.id;

/** A project whose plan was asked for while a session of another one is active. */
export const OTHER_PROJECT = "designer-project";

/** What the designer keeps for a project. `version` goes up when another plan is put in, whose picture then has to be fitted. */
export const designerKeys = (project: string) => {
  const key = projectKey(project);
  return { step: `design ${key} step`, version: `design ${key} version`, separate: `design ${key} separate`, chat: `design ${key} chat`, starting: `design ${key} starting` };
};

/** Starts the chat that writes the plan of a project with the user. It only reads and answers. */
export function useStartPlanning() {
  const { startTask, settings } = useApp();
  return (project: string, goal: string, plan: FlowPlan) => {
    setKept(knownKey(project), planText(plan, readyMembers(settings.team)));
    return startTask({
      prompt: planPrompt(goal, plan, readyMembers(settings.team)),
      title: `Plan: ${goal.split("\n")[0].slice(0, 58)}`,
      permissionMode: "ask",
      models: [plan.lead ?? ""],
      isolated: false,
      cwd: project,
      planFor: projectKey(project),
    });
  };
}

/** The project the designer works on: that of the active session, unless another was asked for. */
export function useDesignerProject(): string {
  const { activeTab } = useApp();
  const [other] = useKept<{ path: string; beside: string } | null>(OTHER_PROJECT, null);
  return other?.beside === activeTab.id ? other.path : runFolder(activeTab);
}

function StepFields({
  plan,
  step,
  team,
  models,
  focus,
  onChange,
  onToggle,
}: {
  plan: FlowPlan;
  step: FlowStep;
  team: TeamMember[];
  /** The only models that can be picked; all of them when left out. */
  models?: string[];
  /** A field to go to; a new object goes there again. */
  focus?: { field: "name" | "task" };
  onChange: (patch: Partial<FlowStep>) => void;
  onToggle: (from: string) => void;
}) {
  const name = useRef<HTMLInputElement>(null);
  const task = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (focus?.field === "name") {
      name.current?.focus();
      name.current?.select();
    } else if (focus) task.current?.focus();
  }, [focus]);
  const others = plan.steps.filter((s) => s.id !== step.id);
  return (
    <div className="space-y-3 text-body text-[var(--text-secondary)]">
      <label className="block space-y-1">
        <span>Name</span>
        <input
          ref={name}
          value={step.name}
          onChange={(e) => onChange({ name: e.target.value })}
          className={FIELD}
        />
      </label>
      <label className="block space-y-1">
        <span>What it should do</span>
        <textarea
          ref={task}
          rows={5}
          placeholder="Say what this step should do"
          value={step.task}
          onChange={(e) => onChange({ task: e.target.value })}
          className={`${FIELD} resize-y`}
        />
      </label>
      <div className="space-y-1">
        <span>Agent</span>
        <div className="flex">
          <ModelSelect
            label="Sangi's choice"
            forAgent
            value={step.member ? `member:${step.member}` : (step.model ?? "")}
            only={models}
            team={team}
            onPick={(picked) =>
              onChange(
                picked.startsWith("member:")
                  ? { member: picked.slice("member:".length), model: undefined }
                  : { member: undefined, model: picked || undefined }
              )
            }
          />
        </div>
      </div>
      {others.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="mb-1">Runs after</legend>
          {others.map((o) => {
            const linked = plan.edges.some((e) => e.from === o.id && e.to === step.id);
            const loops = !linked && wouldLoop(plan.edges, o.id, step.id);
            return (
              <label
                key={o.id}
                title={loops ? "This step already runs before it" : undefined}
                className={`flex items-center gap-2 ${loops ? "opacity-40" : ""}`}
              >
                <input
                  type="checkbox"
                  checked={linked}
                  disabled={loops}
                  onChange={() => onToggle(o.id)}
                />
                <span className="truncate">{o.name}</span>
              </label>
            );
          })}
        </fieldset>
      )}
    </div>
  );
}

function SidePanel({ children }: { children: React.ReactNode }) {
  return (
    <aside className="flow-details w-[46%] max-w-80 shrink-0 space-y-3 overflow-y-auto border-l border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
      {children}
    </aside>
  );
}

function BackToFlow({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className={GHOST} title="Back to flow (Esc)" onClick={onClick}>
      <ArrowLeft className="h-3.5 w-3.5" />
      Back to flow
    </button>
  );
}

function Designer({ project }: { project: string }) {
  const { activeWorkspace, activeTab, tabs, startTask, openFlow, sendPromptTo, closeTab, settings } = useApp();
  const startPlanning = useStartPlanning();
  const keys = designerKeys(project);
  const [permissionMode, setPermissionMode] = useState(settings.defaultPermissionMode);
  const team = readyMembers(settings.team);
  const [plan, setPlanState] = useState<FlowPlan>(() => readPlan(project, runFolder(activeTab) === project ? activeWorkspace : project)
  );
  const [history, setHistory] = useKept<PlanHistory>(historyKey(project), NO_HISTORY);
  const [selected, setSelected] = useKept<string | null>(keys.step, null);
  const [version, setVersion] = useKept(keys.version, 0);
  const [isolated, setIsolated] = useKept(keys.separate, true);
  const [chatting, setChatting] = useKept(keys.chat, false);
  const [focus, setFocus] = useState<{ field: "name" | "task" }>();
  const [busy, setBusy] = useKept(keys.starting, false);
  const [error, setError] = useState<string | null>(null);
  const [replaced, setReplaced] = useState(false);
  const goal = useRef<HTMLTextAreaElement>(null);
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const isRepo = (tabs.find((t) => projectKey(runFolder(t)) === projectKey(project)) ?? activeTab).gitStatus.isGitRepo;

  const show = (next: FlowPlan) => {
    setPlanState(next);
    setError(null);
    savePlan(project, next);
  };
  /** `what` names the change: the same one again right after counts as one for Undo. */
  const change = (next: FlowPlan, what: string) => {
    setHistory((cur) => noteChange(cur, plan, what, Date.now()));
    setReplaced(false);
    show(next);
  };
  const undo = (step: -1 | 1) => {
    const to = stepHistory(history, plan, step);
    if (!to) return;
    setHistory(to.history);
    setReplaced(false);
    show(to.plan);
  };

  const undoRef = useRef(undo);
  undoRef.current = undo;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if (e.defaultPrevented || !isMod(e) || (key !== "z" && key !== "y")) return;
      // A field has its own
      if ((e.target as Element | null)?.closest?.('input:not([type="checkbox"]), textarea, .xterm')) return;
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      e.preventDefault();
      undoRef.current(key === "y" || e.shiftKey ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const { nodes, links } = useMemo(() => flowGraph("Lead agent", plan, []), [plan]);
  const blocked = activeTab.ompState.canStartAgents === false && needsTaskTool(plan, team);
  const step = plan.steps.find((s) => s.id === selected);
  useEscape(Boolean(step) || chatting, () => (step ? setSelected(null) : setChatting(false)));

  // The chat that writes the plan puts each new draft into the picture. Undo brings back the one before.
  const planner = tabs.find((t) => t.planFor === projectKey(project));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const draft = useMemo(() => latestDraft(planner), [planner?.id, planner?.entries]);
  const latest = draft?.id;
  useEffect(() => {
    if (!draft || readSeenDraft(project) === draft.id) return;
    saveSeenDraft(project, draft.id);
    const next = readDraft(draft.text, plan, team);
    if (!next) {
      setError("Sangi's last plan could not be read. Ask it to write the plan again.");
      return;
    }
    const known = getKept<string>(knownKey(project));
    change(next, `draft ${draft.count}`);
    setReplaced(plan.steps.length > 0 && known !== undefined && known !== planText(plan, team));
    setKept(knownKey(project), planText(next, team));
    setVersion((v) => v + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latest]);

  const say = (tab: SessionTab, text: string) =>
    sendPromptTo(tab.id, text, tab.ompState.isStreaming ? "steer" : "prompt");
  /** The chat waits for the user, and nothing here says so yet. */
  const asked = Boolean(planner?.pendingUiRequests.length) && (!chatting || Boolean(step));

  const placed = plan.steps.some((s) => s.x !== undefined);
  const add = () => {
    const id = newId();
    let next = addStep(plan, id);
    if (placed) {
      const at = nodes.find((n) => n.id === (step ?? plan.steps[plan.steps.length - 1])?.id);
      if (at) next = patchStep(next, id, placeAfter(at, nodes));
    }
    // After the step that is selected
    change(step ? toggleLink(next, step.id, id) : next, id);
    setSelected(id);
    setFocus({ field: "name" });
  };

  const remove = (id: string) => {
    change(removeStep(plan, id), "remove");
    setSelected(null);
  };

  const line = (node: FlowNode): NodeLine => {
    if (!node.step) {
      const lead = plan.lead ? modelBadge(plan.lead).name : "Default model";
      return { text: lead, note: "Hands out the steps" };
    }
    const { task, member, model } = node.step;
    const who = team.find((m) => m.id === member)?.name ?? (model ? modelBadge(model).name : "Sangi's choice");
    return task.trim()
      ? { text: who, color: "--text-muted", note: task.trim().split("\n")[0] }
      : { text: "Needs instructions", color: "--status-amber", alert: true, note: who };
  };

  const now = useRef({ planner, active: activeTab.id });
  now.current = { planner, active: activeTab.id };

  const run = async () => {
    const problem = findProblem(plan, team);
    if (problem) {
      setError(problem.text);
      if (problem.step) {
        setSelected(problem.step);
        const at = plan.steps.find((s) => s.id === problem.step);
        setFocus({ field: at?.name.trim() && !at.task.trim() ? "task" : "name" });
      } else if (problem.goal) goal.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const [tabId] = await startTask({
        permissionMode,
        prompt: flowPrompt(plan, team),
        models: [plan.lead ?? ""],
        isolated: isRepo && isolated,
        flow: plan,
        // Not from the copy another run works in
        cwd: project,
      });
      if (here.current) openFlow(tabId);
      setChatting(false);
      // Its work is done, and the sidebar still has it. Not when the user went on with it meanwhile.
      const chat = now.current.planner;
      if (
        here.current && chat && chat.id === planner?.id && !isBusy(chat) && chat.id !== now.current.active &&
        !chat.composerDraft?.trim() && !chat.composerImages?.length
      ) {
        void closeTab(chat.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const problemLine = blocked || error ? (
    <div role="alert" className="shrink-0 px-4 py-1.5 text-body text-[var(--status-red)]">
      {blocked ? BLOCKED_FLOW : error}
    </div>
  ) : replaced && (
    <div role="status" className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-1.5 text-body text-[var(--text-secondary)]">
      Sangi's new plan replaced changes you made meanwhile.
      <button type="button" className={GHOST} onClick={() => undo(-1)}>
        <Undo2 className="h-3.5 w-3.5" />
        Undo
      </button>
    </div>
  );

  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-2">
          <textarea
            ref={goal}
            rows={Math.min(4, plan.goal.split("\n").length)}
            aria-label="Goal"
            value={plan.goal}
            onChange={(e) => change({ ...plan, goal: e.target.value }, "goal")}
            placeholder="Goal of the whole flow"
            className={`${FIELD} min-w-40 flex-[1_1_14rem] resize-none`}
          />
          <button
            type="button"
            aria-pressed={chatting}
            title="Write or change this plan by talking to Sangi"
            onClick={() => {
              setSelected(null);
              setChatting(!chatting || Boolean(step));
            }}
            className={`${GHOST} aria-pressed:bg-[var(--bg-surface-active)] aria-pressed:text-[var(--text-primary)] ${asked ? "border-[var(--status-amber)] text-[var(--status-amber)]" : ""}`}
          >
            <MessagesSquare className="h-3.5 w-3.5" />
            {asked ? "Needs your answer" : "Plan in chat"}
          </button>
          <RunOptions
            lead={plan.lead ?? ""}
            onLead={(lead) => change({ ...plan, lead: lead || undefined }, "lead")}
            mode={permissionMode}
            onMode={setPermissionMode}
            isolated={isRepo ? isolated : undefined}
            onIsolated={setIsolated}
          />
          <button type="button" disabled={busy || blocked} onClick={() => void run()} className={PRIMARY}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Run
          </button>
        </div>
        {problemLine}
        {plan.steps.length === 0 ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-3 overflow-y-auto p-4 text-center">
            <h2 className="text-lead font-semibold tracking-tight">
              {planner?.pendingUiRequests.length ? "Sangi has a question for you" : planner && isBusy(planner) ? "Sangi is working on the plan" : "This plan has no steps yet"}
            </h2>
            <p className="max-w-md text-body leading-relaxed text-[var(--text-secondary)]">
              {chatting
                ? "The steps appear here as soon as Sangi proposes them. You can also add them yourself."
                : "Talk it through with Sangi, begin with a template, or add the first step yourself."}
            </p>
            {history.past.at(-1)?.steps.length ? (
              <button type="button" className={GHOST} onClick={() => undo(-1)}>
                <Undo2 className="h-3.5 w-3.5" />
                Bring back the previous plan
              </button>
            ) : null}
            <div className="mt-2 flex flex-wrap justify-center gap-3">
              {FLOW_TEMPLATES.map((t) => (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => {
                    const next = applyTemplate(t.plan, plan);
                    change(next, "template");
                    setVersion((v) => v + 1);
                    // Only its start is written
                    if (next.goal.trim().endsWith(":")) goal.current?.focus();
                  }}
                  className="flex min-w-40 flex-col gap-2 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4 text-left text-body font-medium transition hover:-translate-y-0.5 hover:border-[var(--brand)]"
                >
                  {t.name}
                  <span className="text-caption font-normal text-[var(--text-muted)]">{t.plan.steps.length} steps</span>
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setVersion((v) => v + 1);
                  add();
                }}
                className="flex min-w-40 flex-col gap-2 rounded-2xl border border-dashed border-[var(--border-default)] p-4 text-left text-body font-medium transition hover:-translate-y-0.5 hover:border-[var(--brand)]"
              >
                Your own
                <span className="text-caption font-normal text-[var(--text-muted)]">Starts with one step</span>
              </button>
            </div>
          </div>
        ) : (
          <FlowCanvas
            nodes={nodes}
            links={links}
            selected={step ? selected : null}
            now={0}
            leadActive={false}
            team={team}
            viewKey={`design ${projectKey(project)}`}
            fitKey={String(version)}
            line={line}
            onSelect={(id) => {
              setFocus(undefined);
              if (id === LEAD_ID) goal.current?.focus();
              setSelected(id === LEAD_ID ? null : id);
            }}
            free={!placed}
            onMove={(places, id) =>
              // All of them get a place at the first drag, or the others would make room
              change({ ...plan, steps: plan.steps.map((s) => ({ ...s, ...places[s.id] })) }, `move ${id}`)
            }
            onTidy={() => {
              if (!placed) return;
              change({ ...plan, steps: plan.steps.map(({ x: _x, y: _y, ...s }) => s) }, "tidy");
            }}
            canLink={(from, to) => !wouldLoop(plan.edges, from, to)}
            onLink={(from, to) => {
              if (plan.edges.some((e) => e.from === from && e.to === to)) return;
              const name = (id: string) => plan.steps.find((s) => s.id === id)?.name;
              if (wouldLoop(plan.edges, from, to)) setError(`${name(to)} already runs before ${name(from)}.`);
              else change(toggleLink(plan, from, to), "link");
            }}
            onUnlink={(from, to) => change(toggleLink(plan, from, to), "unlink")}
            onDelete={remove}
            tools={
              <>
                <div className="flex">
                  <button
                    type="button"
                    onClick={add}
                    title={step ? `Add a step that runs after ${step.name}` : undefined}
                    className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-body text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add step
                  </button>
                </div>
                <div className="flex">
                  <button
                    type="button"
                    aria-label="Undo"
                    title={`Undo (${shortcut("⌘Z")})`}
                    disabled={history.past.length === 0}
                    onClick={() => undo(-1)}
                    className={CANVAS_BUTTON}
                  >
                    <Undo2 className="h-3.5 w-3.5" strokeWidth={1.65} />
                  </button>
                  <button
                    type="button"
                    aria-label="Redo"
                    title={`Redo (${shortcut("⌘⇧Z")})`}
                    disabled={history.future.length === 0}
                    onClick={() => undo(1)}
                    className={CANVAS_BUTTON}
                  >
                    <Redo2 className="h-3.5 w-3.5" strokeWidth={1.65} />
                  </button>
                  <button
                    type="button"
                    aria-label="Clear the plan"
                    title="Clear the plan"
                    onClick={() => {
                      change({ ...EMPTY_FLOW, lead: plan.lead }, "clear");
                      setSelected(null);
                    }}
                    className={CANVAS_BUTTON}
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={1.65} />
                  </button>
                </div>
              </>
            }
          />
        )}
      </div>
      {!step && chatting && (
        <PlanChat
          key={planner?.id ?? "none"}
          tab={planner}
          draftKey={`design ${projectKey(project)} message`}
          started={plan.steps.length > 0}
          onStart={(text) => startPlanning(project, text, plan)}
          onSend={say}
          onClose={() => setChatting(false)}
        />
      )}
      {step && (
        <SidePanel>
          <BackToFlow onClick={() => setSelected(null)} />
          {error && <div className="text-body text-[var(--status-red)]">{error}</div>}
          <StepFields
            key={step.id}
            plan={plan}
            step={step}
            team={team}
            focus={focus}
            onChange={(patch) => change(patchStep(plan, step.id, patch), `${step.id} ${Object.keys(patch)}`)}
            onToggle={(from) => change(toggleLink(plan, from, step.id), `link ${from} ${step.id}`)}
          />
          <button type="button" onClick={() => remove(step.id)} className={`${GHOST} text-[var(--status-red)]`}>
            <Trash2 className="h-3.5 w-3.5" />
            Delete step
          </button>
        </SidePanel>
      )}
    </>
  );
}

function LiveFlow({ tab }: { tab: SessionTab }) {
  const {
    activeTabId, switchTab, sendPromptTo, setTabFlow, stopEverything, openBoard, openFlow, respondToUiRequest, detachPlanner,
  } = useApp();
  const team = readyMembers(tab.team);
  const key = `flow ${sessionKey(tab)}`;
  const [moved, setMoved] = useKept<Record<string, { x: number; y: number }>>(`${key} moved`, {});
  const [selected, setSelected] = useKept<string | null>(`${key} step`, null);
  const [draft, setDraft] = useKept<FlowPlan | null>(`${key} draft`, null);
  const [writing, setWriting] = useState(false);
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const now = useNow(tab.subagents.some(isRunning));

  const { nodes, links } = useMemo(
    () => flowGraph(tab.title, tab.flow ?? null, tab.subagents, moved),
    [moved, tab.flow, tab.subagents, tab.title]
  );
  const node = nodes.find((n) => n.id === selected);
  const added = draft?.steps[draft.steps.length - 1];
  const status = sessionStatus(tab);
  const busy = isBusy(tab) || tab.connectionStatus === "connecting";
  const progress = flowProgress(nodes);
  // omp only takes models it was told about when the session started
  const allowed = [...team.map((m) => m.model), ...(tab.extraModels ?? [])];
  const form = writing && draft && added;
  useEscape(Boolean(form || node), () => (form ? setWriting(false) : select(null)));
  const select = (id: string | null) => {
    setSelected(id);
    // What was written stays, behind “Continue step”
    setWriting(false);
    setNote(null);
  };

  /** The questions of a box: those of its agent, and all others at the lead. */
  const asks = (n: FlowNode) =>
    tab.pendingUiRequests.filter((q) => {
      const asker = nodes.find((other) => other.agent && other.agent.id === q.raw.localAgent);
      return (asker?.id ?? LEAD_ID) === n.id;
    });
  const asking = nodes.find((n) => asks(n).length > 0);
  // Beside its questions the lead has nothing to show, so its panel goes with the last answer
  const leadAsks = nodes.some((n) => n.id === LEAD_ID && asks(n).length > 0);
  const asked = useRef(leadAsks);
  useEffect(() => {
    if (asked.current && !leadAsks) setSelected((cur) => (cur === LEAD_ID ? null : cur));
    asked.current = leadAsks;
  }, [leadAsks, setSelected]);

  const line = (n: FlowNode): NodeLine | undefined => {
    if (asks(n).length > 0) return { text: "Needs your answer", color: "--status-amber", alert: true };
    if (n.id === LEAD_ID) return { text: status.label, color: status.color };
    if (n.agent || !tab.flow) return undefined;
    const text = whyWaiting(tab.flow, nodes, n.id, busy);
    const dim = !busy || text.startsWith("Held back");
    return { text, dim, color: "--text-muted" };
  };

  const send = async (text: string, mode: "steer" | "follow_up", sent: string) => {
    setSending(true);
    const ok = await sendPromptTo(tab.id, text, mode).catch(() => false);
    setSending(false);
    setNote(
      ok ? { text: sent } : { text: "The lead agent did not get it. Check that the session is connected.", bad: true }
    );
    return ok;
  };

  const sendStep = async () => {
    if (!draft || !added || sending) return;
    const problem = tab.ompState.canStartAgents === false && needsTaskTool(draft, team)
      ? BLOCKED_FLOW : flowProblem(draft, team);
    if (problem) {
      setNote({ text: problem, bad: true });
      return;
    }
    if (await send(addedStepPrompt(draft, added, team), "steer", "Sent to the lead agent.")) {
      setTabFlow(tab.id, draft);
      setDraft(null);
      setWriting(false);
      setSelected(added.id);
    }
  };

  /** Into the designer of its project, whichever session is active. */
  const edit = () => {
    const project = runFolder(tab);
    detachPlanner(project);
    replacePlan(project, tab.cwd, tab.flow!);
    setKept(designerKeys(project).version, Date.now());
    setKept(designerKeys(project).step, undefined);
    setKept(OTHER_PROJECT, { path: project, beside: activeTabId });
    openFlow(null);
  };

  const noteLine = note && (
    <div role="status" className={`text-body ${note.bad ? "text-[var(--status-red)]" : "text-[var(--text-secondary)]"}`}>
      {note.text}
    </div>
  );

  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-2 text-body text-[var(--text-secondary)]">
          <span className="flex min-w-0 flex-[1_1_12rem] items-center gap-2">
            <StatusCube color={status.color} pulse={status.pulse} />
            {asking ? (
              <button
                type="button"
                onClick={() => select(asking.id)}
                className="truncate font-medium text-[var(--status-amber)] hover:underline"
              >
                Needs your answer
              </button>
            ) : (
              <span className="shrink-0 text-[var(--text-primary)]">{status.label}</span>
            )}
            {progress && <span className="truncate tabular-nums" title={progress}>{progress}</span>}
          </span>
          {isBusy(tab) && (
            <button
              type="button"
              title="Stop the lead and all its agents"
              onClick={() => void stopEverything(tab.id)}
              className={`${GHOST} hover:text-[var(--status-red)]`}
            >
              <Square className="h-3 w-3" />
              Stop
            </button>
          )}
          {(tab.review?.files.length ?? 0) > 0 && (
            <button type="button" onClick={() => openBoard(tab.id)} className={GHOST}>
              <GitBranch className="h-3.5 w-3.5" />
              Review
            </button>
          )}
          {tab.flow && !busy && (
            <button
              type="button"
              title="Copies this plan into the designer, where you can change it and run it"
              onClick={edit}
              className={GHOST}
            >
              <Pencil className="h-3.5 w-3.5" />
              Edit and run again
            </button>
          )}
          <button
            type="button"
            disabled={tab.connectionStatus !== "ready" || agentsBlocked(tab)}
            onClick={() => {
              if (!draft) setDraft(addStep(tab.flow ?? EMPTY_FLOW, newId()));
              setWriting(true);
              setNote(null);
            }}
            className={GHOST}
          >
            <Plus className="h-3.5 w-3.5" />
            {draft ? "Continue step" : "Add step"}
          </button>
          <button type="button" onClick={() => switchTab(tab.id)} className={GHOST}>
            Open chat
          </button>
        </div>
        {agentsBlocked(tab) && (
          <div role="alert" className="shrink-0 px-4 py-1.5 text-body text-[var(--status-amber)]">
            {BLOCKED_FLOW}
          </div>
        )}
        {!tab.flow && tab.subagents.length === 0 && (
          <div className="shrink-0 px-4 py-1.5 text-body text-[var(--text-muted)]">
            This session has no agents yet. They appear here as soon as it starts some.
          </div>
        )}
        <FlowCanvas
          nodes={nodes}
          links={links}
          selected={form ? null : selected}
          now={now}
          leadActive={sessionStage(tab) === "working"}
          team={team}
          viewKey={key}
          fitKey={key}
          line={line}
          onSelect={select}
          free={Object.keys(moved).length === 0 && !tab.flow?.steps.some((s) => s.x !== undefined)}
          onMove={setMoved}
          onTidy={() => {
            setMoved({});
            if (tab.flow?.steps.some((s) => s.x !== undefined)) {
              setTabFlow(tab.id, { ...tab.flow, steps: tab.flow.steps.map(({ x: _x, y: _y, ...s }) => s) });
            }
          }}
        />
      </div>
      {form ? (
        <SidePanel>
          <BackToFlow onClick={() => setWriting(false)} />
          <StepFields
            plan={draft}
            step={added}
            team={team}
            models={allowed}
            onChange={(patch) => setDraft(patchStep(draft, added.id, patch))}
            onToggle={(from) => setDraft(toggleLink(draft, from, added.id))}
          />
          {noteLine}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={sending} onClick={() => void sendStep()} className={PRIMARY}>
              {sending ? "Sending…" : "Send to lead agent"}
            </button>
            <button
              type="button"
              onClick={() => {
                setDraft(null);
                setWriting(false);
                setNote(null);
              }}
              className={GHOST}
            >
              Discard
            </button>
          </div>
        </SidePanel>
      ) : (
        node && (
          <SidePanel>
            <BackToFlow onClick={() => select(null)} />
            <div className="text-body font-medium text-[var(--text-primary)]">{node.title}</div>
            {asks(node).map((request) => (
              <ExtensionUiCard key={request.id} request={request} onRespond={respondToUiRequest} />
            ))}
            {node.step?.task && (
              <p className="text-body leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
                <LinkedText text={node.step.task} />
              </p>
            )}
            {node.agent ? (
              <AgentRow key={node.agent.id} tabId={tab.id} agent={node.agent} now={now} />
            ) : (
              asks(node).length === 0 && (
                <p className="text-body text-[var(--text-muted)]">{line(node)?.text}</p>
              )
            )}
            {node.id === LEAD_ID && (
              <button type="button" onClick={() => switchTab(tab.id)} className={GHOST}>
                Open chat
              </button>
            )}
            {node.agent?.error && (
              <p className="text-body break-words whitespace-pre-wrap text-[var(--status-red)]">
                <LinkedText text={node.agent.error} />
              </p>
            )}
            {node.step && (node.status === "failed" || node.status === "stopped") && (
              <button
                type="button"
                disabled={sending || tab.connectionStatus !== "ready"}
                onClick={() => void send(retryPrompt(node.title), "follow_up", "Asked the lead agent to run it again.")}
                className={GHOST}
              >
                {sending ? "Sending…" : "Try again"}
              </button>
            )}
            {noteLine}
          </SidePanel>
        )
      )}
    </>
  );
}

/** Chooses between the designer and the sessions that have a flow. */
export function FlowPicker() {
  const { tabs, activeTabId, flowTab, openFlow } = useApp();
  const project = useDesignerProject();
  const tab = tabs.find((t) => t.id === flowTab);
  // A chat that writes a plan shows in the designer
  const projects = useMemo(() => groupOpenTabs(tabs.filter((t) => !t.planFor)), [tabs]);
  const plans = [project, ...tabs.map(runFolder)].filter(
    (path, i, all) => path && all.findIndex((other) => projectKey(other) === projectKey(path)) === i
  );
  const names = shortNames([...new Set([...projects.map((p) => p.path), ...plans])]);
  const ran = (t: SessionTab) => Boolean(t.flow || t.subagents.length > 0);
  return (
    <Menu
      label="Choose a flow"
      title={tab ? `${tab.title}\n${tab.cwd}` : `Plan of ${project}`}
      box="min-w-16"
      panel="w-72"
      className="flex max-w-full min-w-0 items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-1 text-body text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
      trigger={
        <>
          <span className="truncate">{tab ? tab.title : "Designer"}</span>
          {!tab && project && (
            <span className="truncate text-[var(--text-muted)] @max-[560px]:hidden">in {names.get(project)}</span>
          )}
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        </>
      }
    >
      <MenuHeading>Designer</MenuHeading>
      {(plans.length ? plans : [""]).map((path) => (
        <MenuItem
          key={path}
          icon={Pencil}
          label={path ? `Plan of ${names.get(path)}` : "Plan"}
          title={path}
          checked={!tab && projectKey(path) === projectKey(project)}
          onSelect={() => {
            setKept(OTHER_PROJECT, { path, beside: activeTabId });
            openFlow(null);
          }}
        />
      ))}
      {projects.map(({ path, sessions }) => (
        <React.Fragment key={path}>
          <MenuHeading>{names.get(path)}</MenuHeading>
          {[...sessions].sort((a, b) => Number(ran(b)) - Number(ran(a))).map((t) => (
            <MenuItem
              key={t.id}
              label={t.title}
              detail={ran(t) ? sessionStatus(t).label : `${sessionStatus(t).label} · no agents`}
              checked={t.id === tab?.id}
              onSelect={() => openFlow(t.id)}
            />
          ))}
        </React.Fragment>
      ))}
    </Menu>
  );
}

/** Plans drawn as steps, and the same picture live while a session works through them. */
export function FlowView() {
  const { tabs, flowTab } = useApp();
  const project = useDesignerProject();
  const tab = tabs.find((t) => t.id === flowTab);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {flowTab && !tab && (
        <div role="status" className="shrink-0 px-4 pt-2 text-body text-[var(--text-muted)]">
          That session was closed. Here is the designer.
        </div>
      )}
      <div className="flow-body flex min-h-0 flex-1">
        {tab ? <LiveFlow key={sessionKey(tab)} tab={tab} /> : <Designer key={projectKey(project)} project={project} />}
      </div>
    </div>
  );
}
