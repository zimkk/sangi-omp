import type { LocalKind, LocalRun, PermissionMode, Subagent } from "../types/omp";
import {
  openProgram,
  type AccessMode,
  type Program,
  type ProgramAsk,
  type ProgramEvents,
  type Raw,
  type ToolUse,
} from "./localPrograms";
import { splitSelector } from "./modelPicker";
import { isRunning } from "./subagents";

export const PROGRAM_LABELS: Record<LocalKind, string> = {
  agy: "Antigravity",
  claude: "Claude Code",
  codex: "Codex",
};

const PROGRAM_OF: Record<string, LocalKind> = {
  "antigravity-cli": "agy",
  "google-ai-ultra": "agy",
  google: "agy",
  anthropic: "claude",
  "openai-codex": "codex",
  openai: "codex",
};

/** The program that can run a model without omp. */
export const programOf = (model: string): LocalKind | undefined =>
  PROGRAM_OF[splitSelector(model)?.provider ?? ""];

/** Google only lets its own program use this sign-in, so omp cannot run these models itself. */
export const needsProgram = (model: string) => model.startsWith("antigravity-cli/");

/** Told apart from omp's own agents, which could otherwise get the same ID later. */
const SUFFIX = "-cli";
export const localId = (name: string, taken: string[]) => {
  const used = new Set(taken.map((id) => id.toLowerCase()));
  let id = `${name}${SUFFIX}`;
  for (let n = 2; used.has(id.toLowerCase()); n++) id = `${name}${SUFFIX}-${n}`;
  return id;
};

/** The name to show for an agent: the badge next to it already says that a program runs it. */
export const agentTitle = (agent: { id: string; local?: unknown }) =>
  agent.local ? agent.id.replace(/-cli(?=(-\d+)?$)/, "") : agent.id;

const access = (mode: PermissionMode): AccessMode =>
  mode === "yolo" ? "full" : mode === "auto_edits" ? "edits" : mode;

/** How much a program may do by itself, from nothing to everything. It is told when it starts. */
function freedom({ kind, readOnly }: LocalRun, mode: AccessMode): number {
  if (mode === "plan" || (kind === "agy" && readOnly)) return 0;
  if (mode === "full") return 3;
  // The others leave it to the app to tell asking and automatic edits apart
  return kind === "agy" && mode === "ask" ? 1 : 2;
}

/** One agent's chat, kept in the format of omp's own agents so that both are shown and saved alike. */
export class LocalChat {
  /** The message being written, already part of `messages` once it is complete. */
  live: Raw | null = null;
  private stamp = 0;

  constructor(
    private model: string,
    readonly messages: Raw[] = []
  ) {
    this.stamp = Math.max(0, ...messages.map((m) => Number(m.timestamp) || 0));
  }

  /** Never the same twice: the time of a message identifies it. */
  private now() {
    this.stamp = Math.max(Date.now(), this.stamp + 1);
    return this.stamp;
  }

  private writing(): Raw & { content: Raw[] } {
    if (!this.live) {
      const { provider, id } = splitSelector(this.model) ?? { provider: "", id: this.model };
      this.live = { role: "assistant", content: [], provider, model: id, local: true, timestamp: this.now() };
    }
    return this.live as Raw & { content: Raw[] };
  }

  private close(extra: Raw = {}) {
    if (!this.live) return;
    this.messages.push({ ...this.live, ...extra });
    this.live = null;
  }

  user(text: string) {
    this.close();
    this.messages.push({ role: "user", content: text, timestamp: this.now() });
  }

  private append(type: "text" | "thinking", delta: string) {
    if (!delta) return;
    // Text after a tool call is a new message
    if (this.live && this.writing().content.some((b) => b.type === "toolCall")) this.close();
    if (!this.live && !delta.trim()) return;
    const { content } = this.writing();
    const last = content[content.length - 1];
    const block = last?.type === type ? { ...last, [type]: `${last[type]}${delta}` } : { type, [type]: delta };
    // A new object each time, for those who compare
    this.live = { ...this.live, content: last?.type === type ? [...content.slice(0, -1), block] : [...content, block] };
  }

  text = (delta: string) => this.append("text", delta);
  thinking = (delta: string) => this.append("thinking", delta);

  /** Whether this is a call it did not know yet. */
  tool(id: string, use: ToolUse): boolean {
    const call = { type: "toolCall", id, name: use.name, arguments: use.args };
    const replace = (m: Raw) => {
      const content = Array.isArray(m.content) ? (m.content as Raw[]) : [];
      const at = content.findIndex((b) => b.type === "toolCall" && b.id === id);
      return at < 0 ? null : { ...m, content: content.map((b, i) => (i === at ? call : b)) };
    };
    const live = this.live && replace(this.live);
    if (live) {
      this.live = live;
      return false;
    }
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const next = replace(this.messages[i]);
      if (!next) continue;
      this.messages[i] = next;
      return false;
    }
    const cur = this.writing();
    this.live = { ...cur, content: [...cur.content, call] };
    return true;
  }

  toolDone(id: string, { output, isError }: { output: string; isError: boolean }) {
    this.close();
    this.messages.push({
      role: "toolResult",
      toolCallId: id,
      content: [{ type: "text", text: output }],
      isError,
      timestamp: this.now(),
    });
  }

  /** Ends the run. What it used is kept with its last message, as in omp's files. */
  finish(stopReason: "stop" | "error" | "aborted", usage: Raw, errorMessage?: string) {
    this.writing();
    this.close({ stopReason, usage, ...(errorMessage ? { errorMessage } : {}) });
  }

  /** The last thing it said, which is what it reports. */
  report(): string {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const m = this.messages[i];
      if (m.role === "user") break;
      if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
      const text = (m.content as Raw[])
        .filter((b) => b.type === "text")
        .map((b) => String(b.text))
        .join("\n\n")
        .trim();
      if (text) return text;
    }
    return "";
  }

  records(init: Raw): Raw[] {
    const messages = this.live ? [...this.messages, this.live] : this.messages;
    return [{ type: "session_init", ...init }, ...messages.map((message) => ({ type: "message", message }))];
  }
}

export interface LocalStartOptions {
  runId: string;
  kind: LocalKind;
  cwd: string;
  addDirs: string[];
  model?: string;
  effort?: string;
  permissionMode?: string;
  readOnly: boolean;
  resume?: string;
}

export interface LocalEvent {
  runId: string;
  message?: Raw;
  stderr?: string;
  exit?: number;
}

/** The native side, which runs the programs. */
export interface LocalIo {
  start(options: LocalStartOptions): Promise<void>;
  send(runId: string, message: Raw): Promise<void>;
  stop(runId: string): Promise<void>;
}

export interface LocalAsk extends ProgramAsk {
  id: string;
  agentId: string;
}

/** A program's question in the shape of omp's, so that both get the same card and rules. */
export function approvalRequest(ask: LocalAsk): Raw {
  const { kind, title, paths = [] } = ask;
  let line = `Command: ${ask.detail}`;
  if (kind === "edit") {
    // Only a single known file can be accepted by the rules; the user decides on anything else
    line =
      paths.length === 1 && !paths[0].includes("\n")
        ? `Path: ${paths[0]}`
        : `Files: ${paths.join(", ") || "it does not say which"}`;
  }
  const reason = title && title !== ask.detail ? `\n\n${title}` : "";
  return {
    id: ask.id,
    method: "select",
    approval: true,
    title: `Allow tool: ${kind === "command" ? "bash" : kind === "edit" ? "edit" : "tool"}\n${line}${reason}`,
    options: ["Approve", "Deny"],
    localAgent: ask.agentId,
  };
}

export interface LocalEnd {
  report: string;
  /** Who asked for this run. */
  from: "lead" | "user";
  prompt: string;
  /** Stopped by the lead itself or together with it: there is nobody to tell. */
  quiet: boolean;
}

export interface LocalHooks {
  changed(tabId: string, agent: Subagent): void;
  /** Its chat has something new. */
  wrote(tabId: string, agentId: string, live: Raw | null): void;
  ask(tabId: string, ask: LocalAsk): void;
  askGone(tabId: string, askId: string): void;
  ended(tabId: string, agent: Subagent, end: LocalEnd): void;
  save(tabId: string, agentId: string, records: Raw[]): void;
}

export interface LocalJob {
  id: string;
  /** "provider/model" */
  model: string;
  kind: LocalKind;
  effort?: string;
  readOnly: boolean;
  task: string;
  /** Told to the agent before its task, and not shown. */
  intro?: string;
  replaces?: string;
  toolCallId?: string;
  description?: string;
}

/** Where a session's agents work, read anew for every run. */
export interface LocalPlace {
  cwd: string;
  extraDirs: string[];
  mode: PermissionMode;
  /** How many may work at once. */
  limit: number;
}

const CLAUDE_MODES: Record<AccessMode, string> = {
  ask: "acceptEdits",
  edits: "acceptEdits",
  full: "bypassPermissions",
  plan: "plan",
};
const LEVELS = new Set(["low", "medium", "high", "xhigh"]);
const REFRESH_MS = 60;
const SAVE_MS = 5000;
const STOP_MS = 3000;
/** One that is done gets a moment to write its own files. */
const GRACE_MS = 1000;
const STOPPED_FIRST = "It was stopped before it could read this.";
const NEW_RIGHTS =
  "The user has just changed what you may do in this session, so you were interrupted. Go on with your task within your new permissions. If they no longer allow it, stop and report how far you got and what is left.";

/** An agent in one of the programs, through all of its runs. */
class LocalAgent {
  readonly chat: LocalChat;
  /** Stands for the run that is going on, from before its program is there. */
  private current: object | null = null;
  private program: Program | null = null;
  /** Whether the program was given its first message. */
  private launched = false;
  private runId = "";
  private mode: AccessMode = "ask";
  private asks = new Set<string>();
  private lastWords: string[] = [];
  private usage = { input: 0, output: 0, cost: 0 };
  private refresh: ReturnType<typeof setTimeout> | undefined;
  private savedAt = 0;
  private from: "lead" | "user" = "lead";
  private prompt = "";
  /** What it was told and its program does not have yet. */
  private unsent: string[] = [];
  /** How often it was stopped, for messages that wait for the end of a run. */
  private stops = 0;
  /** Resolves when the run ends. */
  private ended: Promise<void> = Promise.resolve();
  private resolveEnded = () => {};
  /** Until the program of the run before is gone, which writes to the same conversation. */
  private cleared: Promise<void> = Promise.resolve();
  private stopping = false;
  private restarting = false;
  /** Its session is over: nothing it does matters any more. */
  private gone = false;
  private quiet = false;

  constructor(
    readonly tabId: string,
    public agent: Subagent,
    private io: LocalIo,
    private hooks: LocalHooks,
    private intro = "",
    saved: Raw[] = [],
    private grace = GRACE_MS
  ) {
    this.chat = new LocalChat(agent.model ?? "", saved);
  }

  get isWorking() {
    return this.current !== null;
  }

  /** Whether there is a conversation or a task to go on with. */
  get canGoOn() {
    return this.agent.local?.sessionId !== undefined || this.unsent.length > 0;
  }

  private patch(next: Partial<Subagent>) {
    this.agent = { ...this.agent, ...next };
    this.touch();
  }

  /** Text arrives word by word; the page is told at a pace it can follow. */
  private touch() {
    this.refresh ??= setTimeout(() => this.flush(), REFRESH_MS);
  }

  private flush() {
    clearTimeout(this.refresh);
    this.refresh = undefined;
    if (this.gone) return;
    this.hooks.changed(this.tabId, this.agent);
    this.hooks.wrote(this.tabId, this.agent.id, this.chat.live);
    if (this.program && Date.now() - this.savedAt > SAVE_MS) this.save();
  }

  private save() {
    this.savedAt = Date.now();
    const { local, description } = this.agent;
    this.hooks.save(this.tabId, this.agent.id, this.chat.records({ local, description }));
  }

  /** Puts a new run in line. */
  prepare(prompt: string, from: "lead" | "user") {
    const again = this.agent.endedAt !== undefined;
    this.ended = new Promise((resolve) => (this.resolveEnded = resolve));
    this.quiet = false;
    this.from = from;
    this.prompt = prompt;
    this.usage = { input: 0, output: 0, cost: 0 };
    this.unsent.push(prompt);
    this.chat.user(prompt);
    this.patch({
      status: "pending",
      activity: "Waiting for a free place",
      error: undefined,
      durationMs: undefined,
      endedAt: undefined,
      startedAt: Date.now(),
      ...(again
        ? {
            toolCount: 0,
            tokens: 0,
            cost: 0,
            earlier: {
              tokens: this.agent.tokens + (this.agent.earlier?.tokens ?? 0),
              cost: this.agent.cost + (this.agent.earlier?.cost ?? 0),
            },
          }
        : {}),
    });
    this.flush();
  }

  async run(runId: string, findPlace: () => LocalPlace | null) {
    const { model = "", local } = this.agent;
    if (!local) return;
    const run = {};
    this.current = run;
    const over = () => this.current !== run;
    const fail = (err: unknown) => {
      if (!over()) this.finish("failed", err instanceof Error ? err.message : String(err));
    };
    this.runId = runId;
    this.launched = false;
    this.lastWords = [];
    const { kind, readOnly, sessionId } = local;
    this.patch({ status: "running", startedAt: Date.now(), activity: `Starting ${PROGRAM_LABELS[kind]}` });
    await this.cleared;
    if (over()) return;
    const place = findPlace();
    if (!place) return fail("Its session was closed.");
    const id = splitSelector(model)?.id ?? model;
    const effort = local.effort && LEVELS.has(local.effort) ? local.effort : undefined;
    this.mode = access(place.mode);
    const program = openProgram(
      kind,
      (message) => void this.io.send(runId, message).catch(fail),
      this.events(() => !over()),
      { cwd: place.cwd, extraDirs: place.extraDirs, model: id, effort, access: this.mode, readOnly, resume: sessionId }
    );
    this.program = program;
    try {
      await this.io.start({
        runId,
        kind,
        cwd: place.cwd,
        addDirs: place.extraDirs,
        model: id,
        effort,
        permissionMode: CLAUDE_MODES[this.mode],
        readOnly,
        resume: sessionId,
      });
    } catch (err) {
      return fail(err);
    }
    if (over()) {
      void this.io.stop(runId).catch(() => {});
      return;
    }
    const prompt = this.unsent.join("\n\n");
    this.launched = true;
    program.start(this.intro && !sessionId ? `${this.intro}\n\n# Your task\n\n${prompt}` : prompt);
  }

  private events(current: () => boolean): ProgramEvents {
    const events: ProgramEvents = {
      session: (sessionId) => {
        const { local } = this.agent;
        this.unsent = [];
        if (local) this.patch({ local: { ...local, sessionId }, activity: undefined });
        this.save();
      },
      text: (delta) => {
        this.chat.text(delta);
        this.patch({ activity: undefined });
      },
      thinking: (delta) => {
        this.chat.thinking(delta);
        this.patch({ activity: "Thinking" });
      },
      tool: (id, use) => {
        const added = this.chat.tool(id, use);
        this.patch({
          activity: toolActivity(use),
          toolCount: this.agent.toolCount + (added ? 1 : 0),
        });
      },
      toolDone: (id, result) => {
        this.chat.toolDone(id, result);
        this.patch({ activity: undefined });
      },
      usage: ({ input, output, cost = 0 }) => {
        this.usage = { input, output, cost };
        this.patch({ tokens: input + output, cost });
      },
      note: (activity) => this.patch({ activity }),
      ask: (id, request) => {
        const askId = `${this.runId}/${id}`;
        this.asks.add(askId);
        this.patch({ activity: "Waiting for your answer" });
        this.hooks.ask(this.tabId, { id: askId, agentId: this.agent.id, ...request });
      },
      askGone: (id) => this.dropAsk(`${this.runId}/${id}`),
      done: (status, error) => this.finish(status, error),
    };
    // A run that was given up may still have something to say
    return Object.fromEntries(
      Object.entries(events).map(([name, fn]) => [
        name,
        (...args: unknown[]) => {
          if (current()) (fn as (...a: unknown[]) => void)(...args);
        },
      ])
    ) as unknown as ProgramEvents;
  }

  private dropAsk(askId: string) {
    if (this.asks.delete(askId)) this.hooks.askGone(this.tabId, askId);
  }

  receive(event: LocalEvent) {
    if (event.runId !== this.runId || !this.program) return;
    if (event.message) this.program.receive(event.message);
    if (event.stderr?.trim()) this.lastWords = [...this.lastWords, event.stderr.trim()].slice(-5);
    if (event.exit !== undefined && this.current) {
      const { kind } = this.agent.local!;
      const why = this.lastWords.length > 0 ? `: ${this.lastWords.join("\n")}` : "";
      this.finish("failed", `${PROGRAM_LABELS[kind]} stopped by itself (code ${event.exit})${why}`);
    }
  }

  /** Whether the message reached this run. False when the run ended first. */
  async message(text: string): Promise<boolean> {
    if (this.stopping) {
      const { stops } = this;
      await this.ended;
      if (this.stops !== stops) throw new Error(STOPPED_FIRST);
      return false;
    }
    if (this.program && this.launched) {
      const run = this.current;
      // An answer that is still open when the run ends does not come any more
      const reached = await Promise.race([
        this.program.message(text).then(() => true),
        this.ended.then(() => false),
      ]).catch((err) => {
        if (this.current === run) throw err;
        return false;
      });
      if (!reached) {
        // Written before the stop, so it does not start it again
        if (this.agent.status === "aborted") throw new Error(STOPPED_FIRST);
        return false;
      }
    } else this.unsent.push(text);
    this.chat.user(text);
    this.touch();
    return true;
  }

  answer(askId: string, allow: boolean): boolean {
    if (!this.asks.delete(askId)) return false;
    this.program?.answer(askId.slice(this.runId.length + 1), allow);
    if (this.asks.size === 0) this.patch({ activity: undefined });
    return true;
  }

  stop(quiet: boolean) {
    this.stops++;
    this.quiet = quiet;
    this.restarting = false;
    this.interrupt("Stopping");
  }

  private interrupt(activity: string) {
    if (!this.current || !this.program) {
      if (isRunning(this.agent)) this.finish("aborted");
      return;
    }
    const run = this.current;
    this.patch({ activity });
    if (this.stopping) return;
    this.stopping = true;
    this.program.interrupt();
    setTimeout(() => {
      if (this.current === run) this.finish("aborted");
    }, STOP_MS);
  }

  /** Whether it may do more by itself than the session's new mode allows. */
  exceeds(mode: PermissionMode) {
    const { local } = this.agent;
    return this.program !== null && !!local && freedom(local, this.mode) > freedom(local, access(mode));
  }

  /**
   * Ends the run without telling anyone and prepares one that goes on under the new permissions,
   * still for the one who had asked for it. False when it is not to go on.
   */
  async interruptToRestart(): Promise<boolean> {
    const { quiet, prompt, from } = this;
    if (this.stopping) return false;
    this.quiet = true;
    this.restarting = true;
    this.interrupt("Changing its permissions");
    await this.ended;
    // At once: messages that wait for the end as well go to the new run
    const again = this.restarting && this.agent.status === "aborted" && !this.gone;
    this.restarting = false;
    if (!again) return false;
    this.prepare(NEW_RIGHTS, from);
    this.prompt = prompt;
    this.quiet = quiet;
    return true;
  }

  /** Ends its program. The next run waits until it is gone. */
  private clear(runId: string, wait: number) {
    const stop = () => this.io.stop(runId).catch(() => {});
    this.cleared = wait > 0 ? new Promise<void>((resolve) => setTimeout(resolve, wait)).then(stop) : stop();
  }

  private settle() {
    this.current = null;
    this.program = null;
    this.stopping = false;
    for (const askId of [...this.asks]) this.dropAsk(askId);
  }

  private finish(status: "completed" | "failed" | "aborted", error?: string) {
    const started = this.program !== null;
    // Its chat shows them as sent, so the next run gets them first
    if (status !== "completed") this.unsent.push(...(this.program?.unreadMessages?.() ?? []));
    this.settle();
    const { input, output, cost } = this.usage;
    this.chat.finish(
      status === "completed" ? "stop" : status === "failed" ? "error" : "aborted",
      started ? { input, output, cost: { total: cost } } : {},
      error
    );
    const now = Date.now();
    this.agent = {
      ...this.agent,
      status,
      error,
      activity: undefined,
      endedAt: now,
      durationMs: now - this.agent.startedAt,
    };
    if (started) this.clear(this.runId, status === "completed" ? this.grace : 0);
    this.resolveEnded();
    if (this.gone) return;
    // It ended by itself before the restart could stop it
    const quiet = this.quiet && !(this.restarting && status !== "aborted");
    this.save();
    this.flush();
    this.hooks.ended(this.tabId, this.agent, {
      report: this.chat.report(),
      from: this.from,
      prompt: this.prompt,
      quiet,
    });
  }

  /** Its session is over or was closed. */
  drop() {
    if (isRunning(this.agent)) {
      const started = this.program !== null;
      this.settle();
      const { input, output, cost } = this.usage;
      this.chat.finish("aborted", { input, output, cost: { total: cost } });
      this.save();
      if (started) this.clear(this.runId, 0);
    }
    this.gone = true;
    this.resolveEnded();
    clearTimeout(this.refresh);
  }
}

function toolActivity({ name, args }: ToolUse): string {
  const detail = String(args.command ?? args.path ?? args.pattern ?? args.query ?? args.title ?? "");
  const verb: Record<string, string> = { read: "Reading", bash: "Running", edit: "Editing", write: "Writing" };
  return `${verb[name] ?? name} ${detail}`.replace(/\s+/g, " ").trim().slice(0, 120);
}

/** All agents that run in the providers' own programs, of all sessions. */
export class LocalAgents {
  private agents = new Map<string, LocalAgent>();
  private queue: LocalAgent[] = [];
  private runs = 0;
  /** What agents of sessions the user stopped have to report. */
  private held = new Map<string, Array<() => void>>();
  private eras = new Map<string, number>();

  constructor(
    private io: LocalIo,
    private hooks: LocalHooks,
    private place: (tabId: string) => LocalPlace | null,
    private grace = GRACE_MS
  ) {}

  private key = (tabId: string, agentId: string) => `${tabId}/${agentId}`;
  has = (tabId: string, agentId: string) => this.agents.has(this.key(tabId, agentId));

  /** Changes when the session of a tab is replaced. */
  era = (tabId: string) => this.eras.get(tabId) ?? 0;

  list = (tabId: string) =>
    [...this.agents.values()].filter((e) => e.tabId === tabId).map((e) => e.agent);

  /** What an agent is writing right now. */
  live = (tabId: string, agentId: string) =>
    this.agents.get(this.key(tabId, agentId))?.chat.live ?? null;

  start(tabId: string, job: LocalJob) {
    const now = Date.now();
    const entry = this.add(
      tabId,
      {
        id: job.id,
        agent: job.id,
        assignment: job.task,
        description: job.description,
        status: "pending",
        model: job.model,
        toolCount: 0,
        tokens: 0,
        cost: 0,
        toolCallId: job.toolCallId,
        startedAt: now,
        local: { kind: job.kind, effort: job.effort, readOnly: job.readOnly, replaces: job.replaces },
      },
      job.intro
    );
    entry.prepare(job.task, "lead");
    this.enqueue(entry);
  }

  private add(tabId: string, agent: Subagent, intro?: string, saved: Raw[] = []): LocalAgent {
    const hooks: LocalHooks = {
      ...this.hooks,
      ended: (tab, ended, end) => {
        const tell = () => this.hooks.ended(tab, ended, end);
        const held = this.held.get(tab);
        if (held) held.push(tell);
        else tell();
        this.pump();
      },
    };
    const entry = new LocalAgent(tabId, agent, this.io, hooks, intro, saved, this.grace);
    this.agents.set(this.key(tabId, agent.id), entry);
    return entry;
  }

  private enqueue(entry: LocalAgent) {
    this.queue.push(entry);
    this.pump();
  }

  private pump() {
    for (const entry of [...this.queue]) {
      const drop = () => (this.queue = this.queue.filter((e) => e !== entry));
      if (entry.agent.status !== "pending" || entry.isWorking) {
        drop();
        continue;
      }
      const place = this.place(entry.tabId);
      if (!place) continue;
      const working = [...this.agents.values()].filter((e) => e.tabId === entry.tabId && e.isWorking);
      if (working.length >= place.limit) continue;
      drop();
      void entry.run(`${this.key(entry.tabId, entry.agent.id)}/${++this.runs}`, () => this.place(entry.tabId));
    }
  }

  /**
   * A message for an agent. One that has finished takes up its conversation again; `saved` is
   * its chat when it ran before the app was started.
   */
  async message(tabId: string, agent: Subagent, text: string, from: "lead" | "user", saved: Raw[] = []) {
    const key = this.key(tabId, agent.id);
    const entry = this.agents.get(key) ?? this.add(tabId, agent, undefined, saved);
    // As often as a run ends just before the message gets to it
    while (isRunning(entry.agent)) {
      if (await entry.message(text)) return;
      if (this.agents.get(key) !== entry) throw new Error("Its session was closed.");
    }
    if (!entry.canGoOn) {
      throw new Error("It ended before it had begun, so there is nothing to go on with.");
    }
    entry.prepare(text, from);
    this.enqueue(entry);
  }

  /** Agents that may do more by themselves than the session's new mode allows start again under it. */
  async restrict(tabId: string, mode: PermissionMode) {
    const over = [...this.agents.values()].filter((e) => e.tabId === tabId && e.exceeds(mode));
    await Promise.all(
      over.map(async (entry) => {
        if (await entry.interruptToRestart()) this.enqueue(entry);
      })
    );
  }

  /** Whether there was anything to stop. */
  stop(tabId: string, agentId: string, quiet = false): boolean {
    const entry = this.agents.get(this.key(tabId, agentId));
    if (!entry || !isRunning(entry.agent)) return false;
    entry.stop(quiet);
    return true;
  }

  /** The user stopped the lead: reports would start it again, so they wait for the next prompt. */
  hold(tabId: string) {
    if (!this.held.has(tabId)) this.held.set(tabId, []);
  }

  /** Reports the lead has not read and that were taken back from it, to tell it later. */
  holdBack(tabId: string, tells: Array<() => void>) {
    const held = this.held.get(tabId);
    if (held) held.unshift(...tells);
    else tells.forEach((tell) => tell());
  }

  release(tabId: string) {
    const held = this.held.get(tabId);
    this.held.delete(tabId);
    held?.forEach((tell) => tell());
  }

  answer(askId: string, allow: boolean): boolean {
    return [...this.agents.values()].some((entry) => entry.answer(askId, allow));
  }

  receive(event: LocalEvent) {
    const agentKey = event.runId.slice(0, event.runId.lastIndexOf("/"));
    this.agents.get(agentKey)?.receive(event);
  }

  /** The records of its chat, unless it has not run since the app was started. */
  transcript(tabId: string, agentId: string): Raw[] | null {
    const chat = this.agents.get(this.key(tabId, agentId))?.chat;
    return chat ? chat.messages.map((message) => ({ type: "message", message })) : null;
  }

  /** The session of a tab is over: its agents end without a report. */
  dropTab(tabId: string) {
    this.eras.set(tabId, this.era(tabId) + 1);
    this.held.delete(tabId);
    for (const [key, entry] of this.agents) {
      if (entry.tabId !== tabId) continue;
      this.agents.delete(key);
      this.queue = this.queue.filter((e) => e !== entry);
      entry.drop();
    }
  }
}

const REPORT = /^The agent (\S+) (finished|failed|was stopped by the user)\b[^\n]*\n\n<report>\n([\s\S]*)\n<\/report>/;

/** What the lead is told when an agent it started this way has ended. */
export function reportPrompt(
  agent: Subagent,
  { report, from, prompt }: LocalEnd
): string {
  const program = PROGRAM_LABELS[agent.local!.kind];
  const how =
    agent.status === "completed"
      ? "finished"
      : agent.status === "failed"
        ? "failed"
        : "was stopped by the user";
  const body = [agent.status === "failed" && agent.error, report].filter(Boolean).join("\n\n");
  const next =
    agent.status === "aborted"
      ? "Do not start it again or replace it."
      : from === "user"
        ? `The user wrote to it directly: “${prompt.replace(/\s+/g, " ").slice(0, 300)}” Take its answer into account; there is no need to repeat it.`
        : "";
  return `The agent ${agent.id} ${how} (${program}, ${agent.model}).\n\n<report>\n${body || "It said nothing."}\n</report>${next ? `\n\n${next}` : ""}`;
}

/** Such a message, to show it as what it is instead of as something the user wrote. */
export function parseReport(
  prompt: string
): { agentId: string; status: "completed" | "failed" | "aborted"; report: string } | null {
  const m = prompt.match(REPORT);
  if (!m) return null;
  const status = m[2] === "finished" ? "completed" : m[2] === "failed" ? "failed" : "aborted";
  return { agentId: m[1], status, report: m[3] };
}
