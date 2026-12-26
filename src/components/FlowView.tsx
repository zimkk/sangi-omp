import React, { useMemo, useState } from "react";
import { Loader2, Play, Plus, Trash2 } from "lucide-react";
import { useApp } from "../store/useAppStore";
import {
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
import { FlowCanvas } from "./FlowCanvas";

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
    <aside className="w-80 shrink-0 space-y-3 overflow-y-auto border-l border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
      {children}
    </aside>
  );
}

function Designer({ onStarted }: { onStarted: (tabId: string) => void }) {
  const { activeWorkspace, gitStatus, startTask, settings } = useApp();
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
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-2">
          <input
            aria-label="Goal"
            value={plan.goal}
            onChange={(e) => setPlan({ ...plan, goal: e.target.value })}
            placeholder="Goal of the whole flow"
            className={`${FIELD} min-w-48 flex-1`}
          />
          <span className="flex w-52" title="The model in charge of the flow">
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
          <button type="button" disabled={busy} onClick={() => void run()} className={PRIMARY}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
            Run
          </button>
        </div>
        {error && (
          <div role="alert" className="shrink-0 px-4 py-1.5 text-body text-[var(--status-red)]">
            {error}
          </div>
        )}
        {plan.steps.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
            <p className="max-w-md text-body leading-relaxed text-[var(--text-secondary)]">
              Draw the work as steps. Each step runs as its own agent, on the model you choose, and
              the lead agent starts them in order.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {FLOW_TEMPLATES.map((t) => (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => {
                    setPlan({ ...t.plan, lead: plan.lead });
                    setVersion((v) => v + 1);
                  }}
                  className={GHOST}
                >
                  {t.name}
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
    const problem = flowProblem(draft, team);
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
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-2 text-body text-[var(--text-secondary)]">
          <span className="min-w-0 flex-1 truncate">{status.label}</span>
          <button
            type="button"
            disabled={tab.connectionStatus !== "ready"}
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
            The lead cannot start agents in this session. Open its chat to see why.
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
            <div className="text-body font-medium text-[var(--text-primary)]">{node.title}</div>
            {node.step?.task && (
              <p className="text-body leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
                {node.step.task}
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

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] px-4 py-1.5">
        {[{ id: DESIGN, title: "Designer" }, ...tabs].map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={(tab?.id ?? DESIGN) === t.id}
            onClick={() => setShown(t.id)}
            className={`max-w-52 shrink-0 truncate rounded-md px-2.5 py-1 text-body ${
              (tab?.id ?? DESIGN) === t.id
                ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            }`}
          >
            {t.title}
          </button>
        ))}
      </div>
      <div className="flex min-h-0 flex-1">
        {tab ? (
          <LiveFlow key={tab.id} tab={tab} />
        ) : (
          <Designer key={activeWorkspace} onStarted={setShown} />
        )}
      </div>
    </div>
  );
}
