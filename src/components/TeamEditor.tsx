import React, { useEffect, useState } from "react";
import { ChevronRight, Plus, RotateCcw, X } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { TEAM_PRESETS, fromPreset, memberNames, readyMembers, teamProblems } from "../lib/team";
import { needsProgram } from "../lib/localAgents";
import { isRunning } from "../lib/subagents";
import type { TeamMember } from "../types/omp";
import { ModelSelect, modelBadge } from "./AgentsPanel";

const FIELD =
  "w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-caption text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]";
const LEVELS = ["low", "medium", "high", "xhigh"];

const newId = () => `member_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-[var(--text-muted)]">{label}</span>
      {children}
    </label>
  );
}

function Member({
  member,
  agentName,
  problem,
  startOpen,
  onChange,
  onRemove,
}: {
  member: TeamMember;
  agentName?: string;
  problem?: string;
  startOpen: boolean;
  onChange: (patch: Partial<TeamMember>) => void;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(startOpen);
  return (
    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-caption">
      <div className="flex items-start gap-1 p-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex min-w-0 flex-1 items-start gap-1.5 text-left"
        >
          <ChevronRight
            className={`mt-0.5 h-3 w-3 shrink-0 text-[var(--text-muted)] transition-transform ${open ? "rotate-90" : ""}`}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-body font-medium text-[var(--text-primary)]">
              {member.name || "Unnamed agent"}
            </span>
            <span className="block truncate font-mono text-micro text-[var(--brand)]">
              {member.model ? modelBadge(member.model).name : "No model"}
              {needsProgram(member.model) && (
                <span className="font-sans text-[var(--text-muted)]"> in Antigravity</span>
              )}
            </span>
            {!open && member.role && (
              <span className="mt-0.5 line-clamp-2 text-[var(--text-secondary)]">{member.role}</span>
            )}
          </span>
        </button>
        <button
          type="button"
          aria-label={`Remove ${member.name || "this agent"}`}
          onClick={onRemove}
          className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--status-red)]"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
      {problem && <p className="px-2 pb-2 text-[var(--status-amber)]">{problem}</p>}
      {open && (
        <div className="space-y-2 border-t border-[var(--border-subtle)] p-2">
          <Field label="Name">
            <input
              value={member.name}
              onChange={(e) => onChange({ name: e.target.value })}
              className={FIELD}
            />
          </Field>
          <Field label="Good at">
            <textarea
              rows={2}
              value={member.role}
              placeholder="The lead reads this to decide who gets a job"
              onChange={(e) => onChange({ role: e.target.value })}
              className={`${FIELD} resize-y`}
            />
          </Field>
          <Field label="Model">
            <span className="flex">
              <ModelSelect
                label="Pick a model"
                forAgent
                value={member.model}
                onPick={(model) => onChange({ model })}
              />
            </span>
          </Field>
          <Field label="Effort">
            <select
              value={member.thinking}
              onChange={(e) => onChange({ thinking: e.target.value })}
              className={FIELD}
            >
              <option value="">Automatic</option>
              {LEVELS.map((level) => (
                <option key={level} value={level}>
                  {level}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Instructions, only for this agent">
            <textarea
              rows={3}
              value={member.instructions}
              onChange={(e) => onChange({ instructions: e.target.value })}
              className={`${FIELD} resize-y`}
            />
          </Field>
          <label className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={member.readOnly}
              onChange={(e) => onChange({ readOnly: e.target.checked })}
            />
            No editing tools
          </label>
          {agentName && (
            <p className="text-micro text-[var(--text-muted)]">
              The lead calls it <span className="font-mono">{agentName}</span>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** The agents a session's lead can give work to: who they are, on which model, for what. */
export function TeamEditor() {
  const {
    settings,
    updateSettings,
    reconnectOmp,
    activeTab,
    availableModels,
    agentModels,
    refreshPrograms,
    modelRows,
    recentModelCount,
  } = useApp();
  useEffect(() => void refreshPrograms(), [refreshPrograms]);
  const [added, setAdded] = useState<string | null>(null);
  const { team } = settings;
  const setTeam = (next: TeamMember[]) => updateSettings({ ...settings, team: next });
  const add = (member: TeamMember) => {
    setTeam([...team, member]);
    setAdded(member.id);
  };
  const preset = (p: (typeof TEAM_PRESETS)[number]) =>
    fromPreset(p, newId(), agentModels, modelRows, recentModelCount);

  const names = memberNames(readyMembers(team));
  const problems = teamProblems(team, availableModels.length > 0 ? agentModels : []);
  const missing = TEAM_PRESETS.filter((p) => !team.some((m) => m.name === p.name));
  const stale = JSON.stringify(readyMembers(team)) !== JSON.stringify(readyMembers(activeTab.team));
  const busy =
    activeTab.ompState.isStreaming || activeTab.awaitingAgents || activeTab.subagents.some(isRunning);

  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
      <div className="text-body font-medium text-[var(--text-primary)]">Team</div>
      <p className="mt-0.5 text-caption leading-relaxed text-[var(--text-muted)]">
        Agents the lead can give work to, each on its own model from any provider you are signed in
        to. The lead is the model you chat with.
      </p>
      {team.length > 0 && (
        <div className="mt-2 space-y-1.5">
          {team.map((member) => (
            <Member
              key={member.id}
              member={member}
              agentName={names.get(member.id)}
              problem={problems.get(member.id)}
              startOpen={member.id === added && !member.model}
              onChange={(patch) => setTeam(team.map((m) => (m.id === member.id ? { ...m, ...patch } : m)))}
              onRemove={() => setTeam(team.filter((m) => m.id !== member.id))}
            />
          ))}
        </div>
      )}
      {team.length === 0 && (
        <button
          type="button"
          disabled={availableModels.length === 0}
          onClick={() => setTeam(TEAM_PRESETS.map(preset))}
          className="mt-2 rounded-md bg-[var(--accent-bg)] px-3 py-1 text-caption font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-40"
        >
          Set up a team
        </button>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {[...(team.length > 0 ? missing : []), null].map((p) => (
          <button
            key={p?.name ?? "own"}
            type="button"
            onClick={() =>
              add(
                p
                  ? preset(p)
                  : { id: newId(), name: "New agent", role: "", model: "", thinking: "", readOnly: false, instructions: "" }
              )
            }
            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] px-2 py-0.5 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <Plus className="h-3 w-3" />
            {p?.name ?? "Your own"}
          </button>
        ))}
      </div>
      {stale && (
        <button
          type="button"
          disabled={busy}
          title={busy ? "Wait until this session has finished" : undefined}
          onClick={() => void reconnectOmp()}
          className="mt-2 inline-flex items-center gap-1.5 text-caption font-medium text-[var(--brand)] disabled:opacity-40"
        >
          <RotateCcw className="h-3 w-3" />
          Reconnect this session to use it
        </button>
      )}
    </section>
  );
}
