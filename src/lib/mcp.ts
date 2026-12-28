import type { FlowPlan, PermissionMode, SessionTab } from "../types/omp";
import { isRunning } from "./subagents";
import { flowProblem } from "./flow";
import { isBusy, sessionStage } from "./orchestration";
import { projectKey, type Projects } from "./projects";

export type Call = { name: string; client: string; args: Record<string, unknown> };
const modes = { ask: "ask", plan: "plan", auto: "auto_edits", bypass: "yolo" } as const;
const publicMode = (mode: PermissionMode) => mode === "yolo" ? "bypass" : mode === "auto_edits" ? "auto" : mode;
function requestedMode(value: unknown): PermissionMode {
  if (typeof value !== "string" || !Object.prototype.hasOwnProperty.call(modes, value)) {
    throw Error("Choose ask, plan, auto or bypass.");
  }
  return modes[value as keyof typeof modes];
}

type Actions = {
  permission: (tab: SessionTab, mode: PermissionMode) => Promise<void>;
  send: (tab: SessionTab, message: string, steer: boolean) => void;
  start: (tab: SessionTab, plan: FlowPlan) => Promise<string>;
  resume: (tab: SessionTab) => Promise<void>;
  redirect: (tab: SessionTab, agent: string, message: string) => Promise<string>;
  cancel: (tab: SessionTab, agent: string) => Promise<boolean>;
  stop: (tab: SessionTab) => Promise<void>;
  diff: (cwd: string) => Promise<string>;
};
function text(value: unknown, size = 16000) {
  if (typeof value !== "string" || !value.trim() || value.length > size) throw Error("Invalid text.");
  return value.trim();
}
function prompt(value: unknown) {
  const message = text(value);
  if (/^[!/]/.test(message)) throw Error("Only plain prompts are supported.");
  return message;
}
export function planOf(goal: unknown, tasks: unknown): FlowPlan {
  if (!Array.isArray(tasks) || !tasks.length || tasks.length > 12) throw Error("Specify 1 to 12 tasks.");
  const plan: FlowPlan = { goal: prompt(goal), steps: [], edges: [] };
  const names = new Map<string,string>();
  for (const item of tasks) {
    const name = text(item?.name, 64);
    const id = "step-" + names.size;
    if (!Array.isArray(item.after) || item.after.length > tasks.length) throw Error("Expected a dependency list.");
    for (const dep of new Set(item.after)) {
      const from = names.get(text(dep,64));
      if (!from) throw Error("Dependencies must name earlier tasks.");
      plan.edges.push({ from, to: id });
    }
    names.set(name,id);
    plan.steps.push({ id, name, task: text(item.task) });
  }
  const problem = flowProblem(plan);
  if (problem) throw Error(problem);
  return plan;
}

const key = (t: SessionTab) => projectKey(t.cwd);
const id = (t: SessionTab) => t.mcpId ?? t.id;
function tools(t: SessionTab) {
  return t.entries.flatMap(e => e.kind === "assistant" ? e.toolCalls : []);
}
function artifacts(t: SessionTab) {
  const items: { id: string; title: string; value: string; image?: boolean }[] = [];
  for (const tool of tools(t)) {
    if (tool.output) items.push({ id: tool.id + "/output", title: tool.toolName, value: tool.output });
    if (tool.diff) items.push({ id: tool.id + "/patch", title: "Patch", value: tool.diff });
    tool.images?.forEach((img,i) => items.push({ id: tool.id + "/image/" + i, title: img.name, value: img.dataUrl, image: true }));
  }
  return items;
}
function runState(t: SessionTab) {
  const last = t.entries.at(-1);
  if (t.connectionStatus === "error" || (last?.kind === "system_notice" && last.level === "error")) return "failed";
  if (t.pendingUiRequests.length) return "approval_required";
  if (t.connectionStatus !== "ready") return t.connectionStatus;
  if (isBusy(t) || (last?.kind === "user" && last.awaitingEcho)) return "working";
  return "completed";
}

function status(t: SessionTab) {
  const latest = tools(t).at(-1);
  return { session: id(t), title: t.title, stage: sessionStage(t), state: runState(t), connection: t.connectionStatus,
    permission: t.permissionMode, mode: publicMode(t.permissionMode), model: t.ompState.model?.id, requests: t.pendingUiRequests.length,
    lastActivity: Math.max(t.entries.at(-1)?.timestamp ?? 0, latest?.finishedAt ?? latest?.startedAt ?? 0),
    tool: latest && { name: latest.toolName, status: latest.status }, queued: t.queuedPrompts.length };
}
type Notice = { cursor: number; project: string; session: string; agent?: string; kind: string; at: number };
type Activity = { at: number; client: string; name: string; mode?: string; project?: string; failed: boolean };
let log: Activity[] = [];
const listeners = new Set<() => void>();
export const activity = {
  read: () => log,
  subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
};
export class McpWorkspace {
  private tabs: SessionTab[] = [];
  private projects: Projects = {};
  private events: Notice[] = [];
  private cursor = Date.now();
  private wake = new Set<() => void>();
  private previous = new Map<string,string>();
  private shared(t: SessionTab) {
    const mode = this.projects[key(t)]?.mcp;
    return (mode === "read" || mode === "develop") && !t.extraDirs.length;
  }
  update(tabs: SessionTab[], projects: Projects) {
    const changed = this.projects !== projects;
    this.projects = projects;
    this.tabs = tabs.filter(t => this.shared(t));
    if (!this.tabs.length) this.events = [];
    else if (changed && this.events.length) this.events = this.events.filter(e => ["read","develop"].includes(projects[e.project]?.mcp ?? ""));
    const next = new Map<string,string>();
    for (const t of this.tabs) {
      const state = runState(t);
      const record = (suffix: string, kind: string) => {
        const k = id(t) + suffix;
        next.set(k,kind);
        const prior = this.previous.get(k);
        if (prior === kind || (kind === "completed" && prior !== "working" && prior !== "approval_required")) return;
        this.events.push({ cursor: ++this.cursor, project: key(t), session: id(t), agent: suffix.slice(1) || undefined, kind, at: Date.now() });
      };
      record("",state);
      const modeKey = id(t) + ":permission";
      const mode = publicMode(t.permissionMode);
      if (this.previous.has(modeKey) && this.previous.get(modeKey) !== mode) {
        this.events.push({ cursor: ++this.cursor, project: key(t), session: id(t), kind: "permission:" + mode, at: Date.now() });
      }
      next.set(modeKey, mode);
      for (const agent of t.subagents) record("/"+agent.id, "agent:" + agent.agent + ":" + agent.status);
    }
    this.previous = next;
    this.events = this.events.slice(-128);
    for (const wake of this.wake) wake();
  }
  private async feed(after?: unknown) {
    if (after !== undefined && (!Number.isSafeInteger(after) || Number(after)<0)) throw Error("Invalid cursor.");
    if (after === this.cursor) await new Promise<void>(resolve => {
      const finish = () => { clearTimeout(timer); this.wake.delete(check); resolve(); };
      const check = () => { if (after !== this.cursor) finish(); };
      const timer = setTimeout(finish,12000);
      this.wake.add(check);
    });
    const reset = Number(after) > this.cursor || Number(after) < (this.events[0]?.cursor ?? this.cursor)-1;
    return { cursor: this.cursor, reset, events: this.events.filter(e => !after || reset || e.cursor > Number(after)) };
  }
  async run(call: Call, actions: Actions) {
    const { name, args } = call;
    const t = this.tabs.find(tab => id(tab) === args.session);
    const project = typeof args.project === "string" ? projectKey(args.project) : t && key(t);
    const audit = (failed: boolean) => {
      if (!this.tabs.length || name === "wait_for_event") return;
      const mode = name === "set_permission_mode" && typeof args.mode === "string" &&
        Object.prototype.hasOwnProperty.call(modes, args.mode) ? args.mode : undefined;
      log = [{ at: Date.now(), client: call.client, name, mode, failed, project }, ...log.slice(0,39)];
      listeners.forEach(fn => fn());
    };
    try {
      const result = await this.execute(name,args,t,project,actions);
      audit(false);
      return result;
    } catch (err) { audit(true); throw err; }
  }
  private async execute(name: string, args: Call["args"], t: SessionTab | undefined, project: string | undefined, actions: Actions) {
    if (name === "get_events" || name === "wait_for_event") return this.feed(name === "get_events" ? undefined : args.after);
    if (name === "list_projects") return [...new Set(this.tabs.map(key))].map(k => ({ project: this.tabs.find(t => key(t) === k)!.cwd, access: this.projects[k].mcp }));
    if (name === "get_usage") return {
      busy: this.tabs.filter(isBusy).length, open: this.tabs.length,
      sessions: this.tabs.map(t => ({ session: id(t), tokens: t.sessionStats?.tokens, cost: t.sessionStats?.cost,
        agents: t.subagents.map(a => ({ id:a.id, name:a.agent, status:a.status, tokens:a.tokens, cost:a.cost })) })),
    };
    const group = this.tabs.filter(t => key(t) === project);
    if (!project || !group.length) throw Error("Open and share the folder in Sangi project settings.");
    if (name === "list_sessions") return group.map(status);
    const canWrite = this.projects[project]?.mcp === "develop";
    if (name === "start_orchestration" && canWrite) {
      const source = group.find(t => t.connectionStatus === "ready" && t.ompState.canStartAgents !== false);
      if (!source) throw Error("No ready OMP session with agent support.");
      return { session: await actions.start(source,planOf(args.goal,args.tasks)) };
    }
    if (!t || key(t) !== project) throw Error("Session unavailable or access denied.");
    switch (name) {
      case "get_status": return status(t);
      case "read_messages": return t.entries.flatMap(e =>
        e.kind === "assistant" || (e.kind === "user" && !e.local)
          ? [{ role:e.kind, text:e.text.slice(-6000), timestamp:e.timestamp }] : []).slice(-20);
      case "list_agents": return t.subagents.map(({id,agent,status,activity,toolCount,cost,tokens}) => ({id,agent,status,activity,toolCount,cost,tokens}));
      case "get_changes": {
        const patch = await actions.diff(t.cwd);
        if (!this.tabs.some(tab => id(tab) === id(t))) throw Error("Session no longer shared.");
        return { files: t.gitStatus.files.slice(0,300), patch:patch.slice(0,64000), truncated:patch.length>64000 };
      }
      case "list_artifacts": return artifacts(t).slice(-200).map(({id,title,image}) => ({id,title,image}));
      case "read_artifact": {
        const item = artifacts(t).find(a => a.id === args.artifact);
        if (!item) throw Error("Unknown artifact.");
        if (!item.image) return { text:item.value.slice(-64000), truncated:item.value.length>64000 };
        const parts = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(item.value);
        if (!parts || parts[2].length>4000000) throw Error("Unsupported or oversized image.");
        return { image:parts[2], mimeType:parts[1] };
      }
    }
    if (!canWrite) throw Error("Development access required.");
    const control = this.projects[project]?.mcpPermissions;
    if (name === "set_permission_mode") {
      const mode = requestedMode(args.mode);
      if (control !== "standard" && control !== "bypass") {
        throw Error("Enable Permission control in Sangi project settings under MCP Integrations.");
      }
      if (mode === "yolo" && control !== "bypass") throw Error("Select Include Bypass in Sangi first.");
      if (t.connectionStatus !== "ready" || t.pendingUiRequests.length) throw Error("Resolve pending requests in Sangi and wait for a ready session.");
      const previous = publicMode(t.permissionMode);
      if (mode !== t.permissionMode) {
        if ((mode === "plan" || t.permissionMode === "plan") && runState(t) === "working") {
          throw Error("Wait for the current turn to finish before switching Plan mode.");
        }
        await actions.permission(t,mode);
      }
      return { session:id(t), previous, mode:publicMode(mode) };
    }
    if (name === "cancel_task" && isBusy(t)) { await actions.stop(t); return { requested:true }; }
    const agent = t.subagents.find(a => a.id === args.agent && !a.local);
    if (name === "cancel_agent" && agent && isRunning(agent)) {
      return { cancelled: await actions.cancel(t,agent.id) };
    }
    if (t.permissionMode === "yolo" && control !== "bypass") throw Error("Switch this session out of Bypass or select Include Bypass in Sangi first.");
    if (name === "resume_session" && ["error","disconnected"].includes(t.connectionStatus) && t.ompState.sessionFile) {
      await actions.resume(t);
      return { reconnecting:true };
    }
    if (t.connectionStatus !== "ready" || t.pendingUiRequests.length) throw Error("Session needs attention in Sangi.");
    if (name === "redirect_agent" && agent) {
      return { delivery: await actions.redirect(t,agent.id,prompt(args.message)) };
    }
    if (name === "send_prompt" || name === "send_feedback") {
      actions.send(t,prompt(args.message),name === "send_feedback");
      return { dispatched:true };
    }
    throw Error("Unsupported action for this session state.");
  }
}
