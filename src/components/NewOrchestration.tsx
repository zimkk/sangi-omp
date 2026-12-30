import React, { useEffect, useMemo, useRef, useState } from "react";
import { Hammer, Loader2, MessagesSquare, Plus, X, Zap } from "lucide-react";
import { useApp } from "../store/useAppStore";
import { EMPTY_FLOW, FLOW_TEMPLATES, applyTemplate } from "../lib/flow";
import { setKept, useKept } from "../lib/kept";
import { projectOf, runFolder, shortNames } from "../lib/openProjects";
import { directPrompt } from "../lib/planChat";
import { replacePlan } from "../lib/plans";
import { projectKey } from "../lib/projects";
import { shortcut } from "../lib/platform";
import { getGitStatus } from "../lib/tauri";
import { useEscape } from "../lib/useEscape";
import type { GitStatusResult } from "../types/omp";
import { ModelSelect, modelBadge } from "./AgentsPanel";
import { BOARD_FRESH, BOARD_PROJECT } from "./BoardView";
import { OTHER_PROJECT, designerKeys, useStartPlanning } from "./FlowView";
import { RunPermissions } from "./RunPermissions";

const MAX_ATTEMPTS = 4;

const WAYS = [
  {
    id: "plan",
    icon: MessagesSquare,
    label: "Plan it in chat",
    text: "Talk it through with Sangi. It draws the steps, you change what you like, then you run it.",
    start: "Start planning",
  },
  {
    id: "build",
    icon: Hammer,
    label: "Build it yourself",
    text: "Add the steps, choose an agent for each and connect them. Start empty or from a template.",
    start: "Open the designer",
  },
  {
    id: "run",
    icon: Zap,
    label: "Start right away",
    text: "Sangi splits the work, picks the agents and begins. You review the result.",
    start: "Start",
  },
] as const;
type Way = (typeof WAYS)[number]["id"];

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Where every orchestration starts: what to do, and who plans it. */
export function NewOrchestration() {
  const { tabs, activeTab, startTask, openNew, openBoard, openFlow, detachPlanner, settings } = useApp();
  const startPlanning = useStartPlanning();
  const [goal, setGoal] = useKept("new goal", "");
  const [way, setWay] = useKept<Way>("new way", "plan");
  const [template, setTemplate] = useKept("new template", "");
  const [models, setModels] = useKept<string[]>("new models", []);
  const [isolated, setIsolated] = useKept("new separate", true);
  const [chosen, setChosen] = useKept("new project", "");
  const [onBoard, setOnBoard] = useKept(BOARD_PROJECT, "");
  // Never kept: elevated access counts for one run
  const [permissionMode, setPermissionMode] = useState(settings.defaultPermissionMode);
  const [git, setGit] = useState<{ path: string; status: GitStatusResult } | null>(null);
  // A start goes on when the user looks at something else, and must not begin twice
  const [busy, setBusy] = useKept("new starting", false);
  const [error, setError] = useKept<string | null>("new error", null);
  const here = useRef(false);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  useEscape(true, () => openNew(false));

  const projects = useMemo(() => {
    const byKey = new Map<string, { path: string; board: string }>();
    for (const tab of tabs) {
      const path = runFolder(tab);
      if (path && !byKey.has(projectKey(path))) byKey.set(projectKey(path), { path, board: projectKey(projectOf(tab)) });
    }
    return [...byKey.values()];
  }, [tabs]);
  const names = useMemo(() => shortNames(projects.map((p) => p.path)), [projects]);
  const find = (key: string) => projects.find((p) => projectKey(p.path) === key);
  const entry =
    find(chosen) ??
    projects.find((p) => p.board === onBoard) ??
    find(projectKey(runFolder(activeTab))) ??
    projects[0];
  const project = entry?.path ?? "";

  useEffect(() => {
    if (!project) return;
    let current = true;
    getGitStatus(project).then(
      (status) => current && setGit({ path: project, status }),
      () => {}
    );
    return () => {
      current = false;
    };
  }, [project]);
  const status = git?.path === project ? git.status : undefined;
  const isRepo = status?.isGitRepo ?? false;
  // Several attempts in one folder would overwrite each other
  const several = isRepo ? models : models.slice(0, 1);
  const separate = isRepo && (isolated || several.length > 1);
  const uncommitted = status?.files.length ?? 0;
  const text = goal.trim();
  const ready = Boolean(project) && (way === "build" || Boolean(text)) && (way !== "run" || Boolean(status));

  const start = async () => {
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    try {
      if (way === "run") {
        const ids = await startTask({
          prompt: directPrompt(text),
          title: text.split("\n")[0].slice(0, 64),
          permissionMode,
          models: several.length > 0 ? several : [""],
          isolated: separate,
          cwd: project,
        });
        setKept(BOARD_FRESH, ids);
        setTimeout(() => setKept(BOARD_FRESH, undefined), 6000);
        if (onBoard && onBoard !== entry?.board) setOnBoard(entry?.board ?? "");
        if (here.current) openBoard();
      } else {
        const empty = { ...EMPTY_FLOW, goal: text };
        const plan = FLOW_TEMPLATES.find((t) => t.name === template)?.plan;
        detachPlanner(project);
        replacePlan(project, project, way === "build" && plan ? applyTemplate(plan, empty) : empty);
        const keys = designerKeys(project);
        setKept(keys.step, undefined);
        setKept(keys.version, Date.now());
        setKept(keys.chat, way === "plan");
        setKept(OTHER_PROJECT, { path: project, beside: activeTab.id });
        if (way === "plan") await startPlanning(project, text, empty);
        if (here.current) openFlow(null);
      }
      setGoal((cur) => (cur.trim() === text ? "" : cur));
      setModels([]);
      setChosen("");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-8">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void start();
        }}
        className="sangi-rise mx-auto max-w-3xl space-y-6"
      >
        <div>
          <h2 className="text-xl font-semibold tracking-tight">New orchestration</h2>
          <p className="mt-1 text-body text-[var(--text-secondary)]">
            Several agents work on one goal, and you see each of them at work.
          </p>
        </div>

        <label className="block space-y-2">
          <span className="text-body font-medium">
            What should get done?
            {way === "build" && <span className="font-normal text-[var(--text-muted)]"> You can also fill this in later.</span>}
          </span>
          <textarea
            autoFocus
            rows={4}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void start();
              }
            }}
            placeholder="For example: add a dark mode, with tests, and have it reviewed"
            className="w-full resize-y rounded-2xl border border-[var(--border-default)] bg-[var(--bg-input)] px-4 py-3 text-lead leading-relaxed text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
          />
        </label>

        <fieldset className="space-y-2">
          <legend className="mb-2 text-body font-medium">How do you want to set it up?</legend>
          <div className="grid gap-2.5 @min-[640px]:grid-cols-3">
            {WAYS.map(({ id, icon: Icon, label, text }) => (
              <label
                key={id}
                className={`relative flex cursor-pointer gap-3 rounded-2xl border p-3.5 transition-colors has-focus-visible:outline-2 has-focus-visible:outline-[var(--brand)] @min-[640px]:flex-col ${
                  way === id
                    ? "border-[var(--brand)] bg-[var(--brand-soft)]"
                    : "border-[var(--border-default)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
                }`}
              >
                <input type="radio" name="way" value={id} checked={way === id} onChange={() => setWay(id)} className="sr-only" />
                <Icon className={`h-5 w-5 shrink-0 ${way === id ? "text-[var(--brand)]" : "text-[var(--text-muted)]"}`} strokeWidth={1.6} />
                <span>
                  <span className="block text-body font-medium">{label}</span>
                  <span className="mt-1 block text-caption leading-relaxed text-[var(--text-secondary)]">{text}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {way === "build" && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-body text-[var(--text-secondary)]">Start with</span>
            {["", ...FLOW_TEMPLATES.map((t) => t.name)].map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={template === name}
                onClick={() => setTemplate(name)}
                className="rounded-full border border-[var(--border-default)] px-3 py-1 text-body text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] aria-pressed:border-[var(--brand)] aria-pressed:bg-[var(--brand-soft)] aria-pressed:text-[var(--text-primary)]"
              >
                {name || "An empty plan"}
              </button>
            ))}
          </div>
        )}
        {way === "run" && (
          <div className="space-y-2.5 text-body text-[var(--text-secondary)]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <label className="flex items-center gap-2">
                Permissions
                <RunPermissions mode={permissionMode} onChange={setPermissionMode} />
              </label>
              {isRepo && (
                <label className="flex items-center gap-1.5" title="Your files stay as they are until you review and merge the result">
                  <input
                    type="checkbox"
                    checked={separate}
                    disabled={several.length > 1}
                    onChange={(e) => setIsolated(e.target.checked)}
                  />
                  Work in a separate copy
                </label>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {several.map((m) => (
                <span key={m} className="inline-flex items-center gap-1 rounded-full border border-[var(--border-default)] py-1 pr-1.5 pl-3 text-[var(--text-primary)]">
                  {modelBadge(m).name}
                  <button
                    type="button"
                    aria-label={`Remove ${modelBadge(m).name}`}
                    onClick={() => setModels(models.filter((x) => x !== m))}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
              {several.length < (isRepo ? MAX_ATTEMPTS : 1) && (
                <span className="flex w-60 items-center gap-1.5" title={isRepo ? "Each model does the whole task on its own, and you keep the best result" : undefined}>
                  {several.length > 0 && <Plus className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />}
                  <ModelSelect
                    label={several.length === 0 ? "Default model" : "Compare with another model"}
                    exclude={several}
                    onPick={(m) => m && setModels([...several, m])}
                  />
                </span>
              )}
            </div>
            {separate && uncommitted > 0 && (
              <p className="text-caption text-[var(--status-amber)]">
                It starts from your last commit, without your {uncommitted} uncommitted {uncommitted === 1 ? "file" : "files"}.
              </p>
            )}
          </div>
        )}

        {(error || !project) && (
          <p role="alert" className="text-body text-[var(--status-red)]">{error ?? "Open a project folder first."}</p>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-4 text-body text-[var(--text-secondary)]">
          {projects.length > 1 ? (
            <label className="flex min-w-0 items-center gap-2">
              Project
              <select
                value={projectKey(project)}
                title={project}
                onChange={(e) => setChosen(e.target.value)}
                className="max-w-52 min-w-0 truncate rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2 py-1 text-[var(--text-primary)]"
              >
                {projects.map(({ path }) => (
                  <option key={path} value={projectKey(path)} title={path}>{names.get(path)}</option>
                ))}
              </select>
            </label>
          ) : (
            project && <span className="truncate" title={project}>In {names.get(project)}</span>
          )}
          <span className="flex-1" />
          <button type="button" title="Back (Esc). What you wrote is kept." onClick={() => openNew(false)} className="rounded-md px-3 py-1.5 hover:bg-[var(--bg-surface-hover)]">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || !ready}
            title={shortcut("⌘Enter")}
            className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-4 py-1.5 font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-40"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {way === "run" && several.length > 1 ? `Start ${several.length} attempts` : WAYS.find((w) => w.id === way)!.start}
          </button>
        </div>
      </form>
    </div>
  );
}
