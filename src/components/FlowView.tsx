import { groupOpenTabs } from "../lib/openProjects";
import React, { useMemo, useState } from "react";
import { Loader2, Play, Plus, Trash2 } from "lucide-react";
import { useApp } from "../store/useAppStore";
import {
  BLOCKED_FLOW,
  needsTaskTool,
  EMPTY_FLOW,
  FLOW_TEMPLATES,
  LEAD_ID,
  addStep,
  addedStepPrompt,
  flowGraph,
  flowProblem,
  flowPrompt,
  parseFlow,
  patchStep,
  removeStep,
  toggleLink,
  wouldLoop,
} from "../lib/flow";
import { agentsBlocked, sessionStage } from "../lib/orchestration";
import { isRunning } from "../lib/subagents";
import { readyMembers } from "../lib/team";
import type { FlowPlan, FlowStep, SessionTab, TeamMember } from "../types/omp";
import { AgentRow, ModelSelect, sessionStatus, useNow } from "./AgentsPanel";
import { RunPermissions } from "./RunPermissions";
import { FlowCanvas } from "./FlowCanvas";
import { LinkedText } from "./WebLink";

const STORAGE_FLOWS = "sangi_omp_flows_v1";
const DESIGN = "design";
const FIELD =
  "w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]";
const GHOST =
  "inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-body text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-40";
const PRIMARY =
  "inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-3 py-1 text-body font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-40";

const newId = () => `step_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

function readPlans(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_FLOWS) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function StepFields({
  plan,
  step,
  team,
  models,
  onChange,
  onToggle,
}: {
  plan: FlowPlan;
  step: FlowStep;
  team: TeamMember[];
  /** The only models that can be picked; all of them when left out. */
  models?: string[];
  onChange: (patch: Partial<FlowStep>) => void;
  onToggle: (from: string) => void;
}) {
  const others = plan.steps.filter((s) => s.id !== step.id);
  return (
    <div className="space-y-3 text-body text-[var(--text-secondary)]">
      <label className="block space-y-1">
        <span>Name</span>
        <input
          value={step.name}
          onChange={(e) => onChange({ name: e.target.value })}
          className={FIELD}
        />
      </label>
      <label className="block space-y-1">
        <span>What it should do</span>
        <textarea
          rows={5}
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
    <aside className="flow-details w-80 shrink-0 space-y-3 overflow-y-auto border-l border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
      {children}
    </aside>
  );
}

function Designer({ onStarted }: { onStarted: (tabId: string) => void }) {
  const { activeWorkspace, activeTab, gitStatus, startTask, settings } = useApp();
  const [permissionMode, setPermissionMode] = useState(settings.defaultPermissionMode);
  const team = readyMembers(settings.team);
  const [plan, setPlanState] = useState<FlowPlan>(() =>
    parseFlow(JSON.stringify(readPlans()[activeWorkspace] ?? null))
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [isolated, setIsolated] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setPlan = (next: FlowPlan) => {
    setPlanState(next);
    setError(null);
    localStorage.setItem(STORAGE_FLOWS, JSON.stringify({ ...readPlans(), [activeWorkspace]: next }));
  };

  const { nodes, links } = useMemo(() => flowGraph("Lead agent", plan, []), [plan]);
  const blocked = activeTab.ompState.canStartAgents === false && needsTaskTool(plan, team);
  const step = plan.steps.find((s) => s.id === selected);

  const add = () => {
    const id = newId();
    setPlan(addStep(plan, id));
    setSelected(id);
  };

  const run = async () => {
    const problem = flowProblem(plan, team);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    try {
      const [tabId] = await startTask({
        permissionMode,
        prompt: flowPrompt(plan, team),
        models: [plan.lead ?? ""],
        isolated: gitStatus.isGitRepo && isolated,
        flow: plan,
      });
      onStarted(tabId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-2">
          <input
            aria-label="Goal"
            value={plan.goal}
            onChange={(e) => setPlan({ ...plan, goal: e.target.value })}
            placeholder="Goal of the whole flow"
            className={`${FIELD} min-w-40 flex-1`}
          />
          <span className="flex w-52 max-w-full" title="The model in charge of the flow">
            <ModelSelect
              label="Lead: default model"
              value={plan.lead ?? ""}
              onPick={(lead) => setPlan({ ...plan, lead: lead || undefined })}
            />
          </span>
          <button type="button" onClick={add} className={GHOST}>
            <Plus className="h-3.5 w-3.5" />
            Add step
          </button>
          {plan.steps.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setPlan({ ...EMPTY_FLOW, lead: plan.lead });
                setSelected(null);
              }}
              className={GHOST}
            >
              Clear
            </button>
          )}
          {gitStatus.isGitRepo && (
            <label className="flex items-center gap-1.5 text-caption text-[var(--text-secondary)]">
              <input type="checkbox" checked={isolated} onChange={(e) => setIsolated(e.target.checked)} />
              Separate copy
            </label>
          )}
          <RunPermissions mode={permissionMode} onChange={setPermissionMode} />
          <button type="button" disabled={busy || blocked} onClick={() => void run()} className={PRIMARY}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Run
          </button>
        </div>
        {(blocked || error) && (
          <div role="alert" className="shrink-0 px-4 py-1.5 text-body text-[var(--status-red)]">
            {blocked ? BLOCKED_FLOW : error}
          </div>
        )}
        {plan.steps.length === 0 ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center-safe gap-3 overflow-y-auto p-4 text-center">
            <h2 className="text-lead font-semibold tracking-tight">Design a workflow</h2>
            <p className="max-w-md text-lead leading-relaxed text-[var(--text-secondary)]">
              Start with a template or add a step. Choose an agent for each step and connect the ones that depend on each other.
            </p>
            <div className="mt-2 flex flex-wrap justify-center gap-3">
              {FLOW_TEMPLATES.map((t) => (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => {
                    setPlan({ ...t.plan, lead: plan.lead });
                    setVersion((v) => v + 1);
                  }}
                  className="flex min-w-40 flex-col gap-2 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-4 text-left text-body font-medium transition hover:-translate-y-0.5 hover:border-[var(--brand)]"
                >
                  {t.name}
                  <span className="text-caption font-normal text-[var(--text-muted)]">{t.plan.steps.length} steps</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <FlowCanvas
            nodes={nodes}
            links={links}
            selected={selected}
            now={0}
            leadActive={false}
            team={team}
            fitKey={String(version)}
            onSelect={setSelected}
            onMove={(id, x, y) => id !== LEAD_ID && setPlan(patchStep(plan, id, { x, y }))}
            onLink={(from, to) => setPlan(toggleLink(plan, from, to))}
          />
        )}
      </div>
      {step && (
        <SidePanel>
          <button type="button" className={GHOST} onClick={() => setSelected(null)}>Done</button>
          <StepFields
            key={step.id}
            plan={plan}
            step={step}
            team={team}
            onChange={(patch) => setPlan(patchStep(plan, step.id, patch))}
            onToggle={(from) => setPlan(toggleLink(plan, from, step.id))}
          />
          <button
            type="button"
            onClick={() => {
              setPlan(removeStep(plan, step.id));
              setSelected(null);
            }}
            className={`${GHOST} text-[var(--status-red)]`}
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete step
          </button>
        </SidePanel>
      )}
    </>
  );
}

function LiveFlow({ tab }: { tab: SessionTab }) {
  const { switchTab, sendPromptTo, setTabFlow } = useApp();
  const team = readyMembers(tab.team);
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<FlowPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const now = useNow(tab.subagents.some(isRunning));

  const { nodes, links } = useMemo(
    () => flowGraph(tab.title, tab.flow ?? null, tab.subagents, moved),
    [moved, tab.flow, tab.subagents, tab.title]
  );
  const node = nodes.find((n) => n.id === selected);
  const added = draft?.steps[draft.steps.length - 1];
  const status = sessionStatus(tab);
  // omp only takes models it was told about when the session started
  const allowed = [...team.map((m) => m.model), ...(tab.extraModels ?? [])];

  const sendStep = async () => {
    if (!draft || !added) return;
    const problem = tab.ompState.canStartAgents === false && needsTaskTool(draft, team)
      ? BLOCKED_FLOW : flowProblem(draft, team);
    if (problem) {
      setError(problem);
      return;
    }
    if (await sendPromptTo(tab.id, addedStepPrompt(draft, added, team), "steer")) {
      setTabFlow(tab.id, draft);
      setDraft(null);
      setError(null);
    } else {
      setError("The lead agent did not get the step. Check that the session is connected.");
    }
  };

  return (
    <>
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-2 text-body text-[var(--text-secondary)]">
          <span className="min-w-0 flex-1 truncate">{status.label}</span>
          <button
            type="button"
            disabled={tab.connectionStatus !== "ready" || agentsBlocked(tab)}
            onClick={() => {
              setDraft(addStep(tab.flow ?? EMPTY_FLOW, newId()));
              setSelected(null);
            }}
            className={GHOST}
          >
            <Plus className="h-3.5 w-3.5" />
            Add step
          </button>
          <button type="button" onClick={() => switchTab(tab.id)} className={GHOST}>
            {tab.pendingUiRequests.length > 0 ? "Answer in chat" : "Open chat"}
          </button>
        </div>
        {agentsBlocked(tab) && (
          <div role="alert" className="shrink-0 px-4 py-1.5 text-body text-[var(--status-amber)]">
            {BLOCKED_FLOW}
          </div>
        )}
        <FlowCanvas
          nodes={nodes}
          links={links}
          selected={selected}
          now={now}
          leadActive={sessionStage(tab) === "working"}
          team={team}
          fitKey={tab.id}
          onSelect={(id) => {
            setSelected(id);
            if (id) setDraft(null);
          }}
          onMove={(id, x, y) => setMoved((cur) => ({ ...cur, [id]: { x, y } }))}
        />
      </div>
      {draft && added ? (
        <SidePanel>
          <StepFields
            plan={draft}
            step={added}
            team={team}
            models={allowed}
            onChange={(patch) => setDraft(patchStep(draft, added.id, patch))}
            onToggle={(from) => setDraft(toggleLink(draft, from, added.id))}
          />
          {error && <div className="text-body text-[var(--status-red)]">{error}</div>}
          <div className="flex gap-2">
            <button type="button" onClick={() => void sendStep()} className={PRIMARY}>
              Send to lead agent
            </button>
            <button
              type="button"
              onClick={() => {
                setDraft(null);
                setError(null);
              }}
              className={GHOST}
            >
              Cancel
            </button>
          </div>
        </SidePanel>
      ) : (
        node &&
        node.id !== LEAD_ID && (
          <SidePanel>
            <button type="button" className={GHOST} onClick={() => setSelected(null)}>Back to flow</button>
            <div className="text-body font-medium text-[var(--text-primary)]">{node.title}</div>
            {node.step?.task && (
              <p className="text-body leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
                <LinkedText text={node.step.task} />
              </p>
            )}
            {node.agent ? (
              <AgentRow key={node.agent.id} tabId={tab.id} agent={node.agent} now={now} />
            ) : (
              <p className="text-body text-[var(--text-muted)]">Not started yet.</p>
            )}
          </SidePanel>
        )
      )}
    </>
  );
}

/** Plans drawn as steps, and the same picture live while a session works through them. */
export function FlowView() {
  const { tabs, activeTabId, activeWorkspace } = useApp();
  const active = tabs.find((t) => t.id === activeTabId);
  const [shown, setShown] = useState<string>(() => {
    const busy = active?.subagents.length || active?.flow ? active : undefined;
    return (busy ?? tabs.find((t) => t.subagents.some(isRunning)))?.id ?? DESIGN;
  });
  const tab = tabs.find((t) => t.id === shown);
  const projects = useMemo(() => groupOpenTabs(tabs), [tabs]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b border-[var(--border-subtle)] px-4 py-2">
        <button type="button" onClick={() => setShown(DESIGN)}
          aria-pressed={!tab}
          className="rounded-lg px-3 py-1.5 text-body hover:bg-[var(--bg-surface-hover)] aria-pressed:bg-[var(--bg-surface-active)]">
          Designer
        </button>
        <select aria-label="View session flow" value={tab?.id ?? DESIGN}
          onChange={(e) => setShown(e.target.value)}
          className="min-w-0 max-w-md truncate rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 py-1 text-body">
          <option value={DESIGN}>View session flow…</option>
          {projects.map(({ path, sessions }) => (
            <optgroup key={path} label={path}>
              {sessions.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
            </optgroup>
          ))}
        </select>
      </div>
      <div className="flow-body flex min-h-0 flex-1">
        {tab ? (
          <LiveFlow key={tab.id} tab={tab} />
        ) : (
          <Designer key={activeWorkspace} onStarted={setShown} />
        )}
      </div>
    </div>
  );
}
