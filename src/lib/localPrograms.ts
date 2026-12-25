import type { LocalKind } from "../types/omp";

/**
 * What the providers' own programs say, each in its own protocol, turned into the same few
 * calls. Every program runs its own agent and tools: the app hands over a whole job, shows
 * what happens, and passes on the user's messages and answers.
 */
export type Raw = Record<string, unknown>;

export interface ToolUse {
  name: string;
  args: Raw;
}

export interface ProgramAsk {
  kind: "edit" | "command" | "other";
  title: string;
  detail: string;
  /** The files an edit is about, as far as the program names them. */
  paths?: string[];
}

export interface ProgramEvents {
  /** The program's own ID of the conversation, to go on with it later. It has the task by then. */
  session(id: string): void;
  text(delta: string): void;
  thinking(delta: string): void;
  tool(id: string, use: ToolUse): void;
  toolDone(id: string, result: { output: string; isError: boolean }): void;
  /** Of this run so far. `input` leaves out what came from the cache. */
  usage(total: { input: number; output: number; cost?: number }): void;
  note(activity: string): void;
  ask(id: string, request: ProgramAsk): void;
  askGone(id: string): void;
  /** It takes no more messages after this. */
  done(status: "completed" | "failed" | "aborted", error?: string): void;
}

export type AccessMode = "ask" | "edits" | "full" | "plan";

export interface ProgramOptions {
  cwd: string;
  extraDirs: string[];
  /** Without the provider. */
  model: string;
  effort?: string;
  access: AccessMode;
  readOnly: boolean;
  /** An earlier conversation to go on with. */
  resume?: string;
}

export interface Program {
  start(prompt: string): void;
  /** Reaches it while it works. */
  message(text: string): Promise<void>;
  answer(askId: string, allow: boolean): void;
  interrupt(): void;
  receive(message: Raw): void;
  /** Messages it accepted and has not read yet. They are lost when it ends. */
  unreadMessages?(): string[];
}

const MAX_OUTPUT = 20_000;
const MODEL_TRIES = 3;
const MODEL_WAIT_MS = 1500;

const record = (value: unknown): Raw =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : {};
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(record) : []);
const str = (value: unknown) => (typeof value === "string" ? value : "");
const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const clip = (text: string) =>
  text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n… (cut)` : text;
/** Windows paths come with either slash, and as `/C:/…`. */
const plainPath = (path: string) => {
  const plain = path.replace(/^\/(?=[a-z]:\/)/i, "");
  return /^[a-z]:/i.test(plain) ? plain.replace(/\\/g, "/") : plain;
};
const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

type Send = (message: Raw) => void;

/** Requests with answers over a line-based connection, as `agy` and `codex` use them. */
class Calls {
  private next = 1;
  private waiting = new Map<unknown, { resolve: (r: Raw) => void; reject: (e: Error) => void }>();

  constructor(
    private send: Send,
    private envelope: Raw
  ) {}

  call(method: string, params: Raw): Promise<Raw> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.send({ ...this.envelope, id, method, params });
    });
  }

  notify(method: string, params: Raw) {
    this.send({ ...this.envelope, method, params });
  }

  reply(id: unknown, result: Raw) {
    this.send({ ...this.envelope, id, result });
  }

  refuse(id: unknown, text: string) {
    this.send({ ...this.envelope, id, error: { code: -32601, message: text } });
  }

  /** Whether the message was the answer to a call. */
  settle(msg: Raw): boolean {
    if (msg.id === undefined || msg.method !== undefined) return false;
    const waiting = this.waiting.get(msg.id);
    this.waiting.delete(msg.id);
    if (msg.error) waiting?.reject(new Error(str(record(msg.error).message) || "It refused the request."));
    else waiting?.resolve(record(msg.result));
    return true;
  }
}

/** Google's `agy`, through the Agent Client Protocol it offers to other apps (`agy acp`). */
export class AgyProgram implements Program {
  private calls: Calls;
  private sessionId = "";
  /** While it replays an earlier conversation, which the app already has. */
  private loading = true;
  /** A message sent during a turn ends the call before it early and carries the turn on. */
  private open = 0;
  private asks = new Map<string, { id: unknown; allow?: string; deny?: string }>();
  /** Since its last tool call. */
  private said = "";
  private reminded = false;
  private stopped = false;

  constructor(
    send: Send,
    private on: ProgramEvents,
    private opts: ProgramOptions
  ) {
    this.calls = new Calls(send, { jsonrpc: "2.0" });
  }

  start(prompt: string) {
    void this.run(prompt).catch((err) => this.on.done("failed", message(err)));
  }

  private async run(prompt: string) {
    const { cwd, resume, model, effort, access, readOnly } = this.opts;
    await this.calls.call("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "sangi-omp", title: "Sangi-omp", version: "1" },
    });
    let options: Raw[] = [];
    const values = (id: string) =>
      list(options.find((o) => o.id === id)?.options).map((o) => str(o.value));
    const offers = (id: string, value: string) => values(id).includes(value);
    // Its list of models can be incomplete for a moment, such as right after it updated itself
    for (let left = MODEL_TRIES; left > 0 && !offers("model", model); left--) {
      if (left < MODEL_TRIES) await new Promise((resolve) => setTimeout(resolve, MODEL_WAIT_MS));
      const opened = resume
        ? await this.calls.call("session/load", { sessionId: resume, cwd, mcpServers: [] })
        : await this.calls.call("session/new", { cwd, mcpServers: [] });
      this.sessionId = resume ?? str(opened.sessionId);
      options = list(opened.configOptions);
    }
    const set = async (configId: string, value: string) => {
      const res = await this.calls.call("session/set_config_option", {
        sessionId: this.sessionId,
        configId,
        value,
      });
      if (Array.isArray(res.configOptions)) options = list(res.configOptions);
    };
    if (!offers("model", model)) {
      throw new Error(`agy does not offer the model ${model}. It has: ${values("model").join(", ") || "none"}.`);
    }
    await set("model", model);
    if (effort && offers("thought_level", effort)) await set("thought_level", effort);
    // Its plan mode is the one that keeps it from changing files
    const mode = readOnly || access === "plan" ? "plan" : access === "ask" ? "default" : "accept-edits";
    if (!offers("mode", mode)) throw new Error(`agy has no ${mode} mode. Update it with \`agy update\`.`);
    await set("mode", mode);
    this.loading = false;
    this.on.session(this.sessionId);
    this.prompt(
      mode === "plan"
        ? `${prompt}\n\nGive your whole answer directly in your message, without writing a plan or an artifact first.`
        : prompt
    );
  }

  private prompt(text: string) {
    this.open++;
    this.calls
      .call("session/prompt", { sessionId: this.sessionId, prompt: [{ type: "text", text }] })
      .then(
        (res) => {
          this.open--;
          const usage = record(res.usage);
          if (usage.totalTokens !== undefined) this.usage(usage);
          if (this.open > 0) return;
          if (this.stopped || res.stopReason === "cancelled") return this.on.done("aborted");
          // It reports some failures as its answer
          const failure = this.said.trim().match(/^⚠\s*([\s\S]+)$/)?.[1];
          if (failure) return this.on.done("failed", failure);
          if (res.stopReason === "refusal") return this.on.done("failed", "The model refused the task.");
          // It ends without a word when a command was not allowed
          if (!this.said.trim() && !this.reminded) {
            this.reminded = true;
            return this.prompt(
              "You stopped without an answer. Give your final report now, from what you have so far, and say what you could not do."
            );
          }
          this.on.done("completed");
        },
        (err) => {
          this.open--;
          if (this.open === 0) this.on.done(this.stopped ? "aborted" : "failed", message(err));
        }
      );
  }

  private usage(u: Raw) {
    this.on.usage({
      input: num(u.inputTokens) + num(u.cachedWriteTokens),
      output: num(u.outputTokens) + num(u.thoughtTokens),
    });
  }

  async message(text: string) {
    if (this.loading) throw new Error("It is still starting. Try again in a moment.");
    this.prompt(text);
  }

  answer(askId: string, allow: boolean) {
    const ask = this.asks.get(askId);
    if (!ask) return;
    this.asks.delete(askId);
    const optionId = allow ? ask.allow : ask.deny;
    this.calls.reply(ask.id, {
      outcome: optionId ? { outcome: "selected", optionId } : { outcome: "cancelled" },
    });
  }

  interrupt() {
    this.stopped = true;
    // It does not have the task yet
    if (this.loading) return this.on.done("aborted");
    for (const [id, ask] of this.asks) {
      this.calls.reply(ask.id, { outcome: { outcome: "cancelled" } });
      this.on.askGone(id);
    }
    this.asks.clear();
    this.calls.notify("session/cancel", { sessionId: this.sessionId });
  }

  receive(msg: Raw) {
    if (this.calls.settle(msg)) return;
    const params = record(msg.params);
    if (msg.method === "session/request_permission") {
      const call = record(params.toolCall);
      const options = list(params.options);
      const find = (...kinds: string[]) =>
        str(kinds.flatMap((k) => options.filter((o) => o.kind === k)).at(0)?.optionId) || undefined;
      const askId = `${str(call.toolCallId)}:${String(msg.id)}`;
      this.asks.set(askId, {
        id: msg.id,
        allow: find("allow_once", "allow_always"),
        deny: find("reject_once", "reject_always"),
      });
      const { args } = agyTool(call);
      const title = str(call.title);
      if (EDITS.has(str(call.kind))) {
        const paths = [str(record(call.rawInput ?? call.args).Path), ...list(call.locations).map((l) => str(l.path))]
          .filter(Boolean)
          .map(plainPath);
        this.on.ask(askId, { kind: "edit", title, detail: "", paths: [...new Set(paths)] });
      } else {
        const kind = call.kind === "execute" ? "command" : "other";
        this.on.ask(askId, { kind, title, detail: str(args.command) || str(args.path) || title });
      }
      return;
    }
    if (msg.id !== undefined) return this.calls.refuse(msg.id, "Not supported");
    if (msg.method !== "session/update" || this.loading) return;
    const update = record(params.update);
    const content = record(update.content);
    switch (update.sessionUpdate) {
      case "agent_message_chunk":
        this.said += str(content.text);
        this.on.text(str(content.text));
        break;
      case "agent_thought_chunk":
        this.on.thinking(str(content.text));
        break;
      case "tool_call":
      case "tool_call_update": {
        const id = str(update.toolCallId);
        if (update.sessionUpdate === "tool_call") this.said = "";
        this.on.tool(id, agyTool(update));
        if (update.status === "completed" || update.status === "failed") {
          this.on.toolDone(id, { output: agyOutput(update), isError: update.status === "failed" });
        }
        break;
      }
      case "usage_update": {
        const turn = record(record(record(update._meta).antigravity).turnUsage);
        if (turn.totalTokens !== undefined) this.usage(turn);
        break;
      }
    }
  }
}

const EDITS = new Set(["edit", "delete", "move"]);

function agyTool(call: Raw): ToolUse {
  const input = record(call.rawInput ?? call.args);
  const path = plainPath(str(input.Path) || str(list(call.locations)[0]?.path));
  switch (call.kind) {
    case "read":
      return { name: "read", args: { path } };
    case "edit":
      return str(input.Content)
        ? { name: "write", args: { path, content: clip(str(input.Content)) } }
        : { name: "edit", args: { path } };
    case "execute":
      return { name: "bash", args: { command: str(input.CommandLine) || str(call.title) } };
    case "search":
      return { name: "grep", args: { pattern: str(input.Query) || str(call.title), path } };
    default:
      return { name: str(call.name) || str(call.kind) || "tool", args: { title: str(call.title), ...input } };
  }
}

function agyOutput(update: Raw): string {
  if (str(update.rawOutput)) return clip(str(update.rawOutput));
  return clip(
    list(update.content)
      .map((c) => str(record(c.content).text))
      .filter(Boolean)
      .join("\n")
  );
}

/** OpenAI's `codex`, through the server it offers for embedding (`codex app-server`). */
export class CodexProgram implements Program {
  private calls: Calls;
  private threadId = "";
  private turnId = "";
  private asks = new Map<string, unknown>();
  private lastError = "";
  private stopped = false;
  /** Whether it was given the task. */
  private asked = false;
  /** Agent messages whose text came in pieces. */
  private streamed = new Set<string>();
  /** The files of each change, which its question about one leaves out. */
  private changes = new Map<string, string[]>();
  /** What the conversation had used before this run: Codex counts all of it. */
  private before: { input: number; output: number } | null = null;
  private unread: string[] = [];

  constructor(
    send: Send,
    private on: ProgramEvents,
    private opts: ProgramOptions
  ) {
    this.calls = new Calls(send, {});
  }

  start(prompt: string) {
    void this.run(prompt).catch((err) => this.on.done("failed", message(err)));
  }

  private async run(prompt: string) {
    const { cwd, resume, model, effort, access, readOnly, extraDirs } = this.opts;
    await this.calls.call("initialize", {
      clientInfo: { name: "sangi_omp", title: "Sangi-omp", version: "1" },
    });
    this.calls.notify("initialized", {});
    const closed = readOnly || access === "plan";
    const settings = {
      cwd,
      model,
      sandbox: closed ? "read-only" : access === "full" ? "danger-full-access" : "workspace-write",
      approvalPolicy: access === "plan" || (access === "full" && !readOnly) ? "never" : "on-request",
      // Otherwise Codex can have a model of its own answer in the user's place
      approvalsReviewer: "user",
      ...(extraDirs.length > 0 && !closed
        ? { config: { sandbox_workspace_write: { writable_roots: extraDirs } } }
        : {}),
    };
    const opened = resume
      ? await this.calls.call("thread/resume", { threadId: resume, excludeTurns: true, ...settings })
      : await this.calls.call("thread/start", settings);
    this.threadId = str(record(opened.thread).id);
    this.asked = true;
    const turn = await this.calls.call("turn/start", {
      threadId: this.threadId,
      input: [{ type: "text", text: prompt }],
      ...(effort ? { effort } : {}),
    });
    this.turnId = str(record(turn.turn).id) || this.turnId;
    this.on.session(this.threadId);
    if (this.stopped) this.interrupt();
  }

  async message(text: string) {
    if (!this.turnId) throw new Error("It is still starting. Try again in a moment.");
    await this.calls.call("turn/steer", {
      threadId: this.threadId,
      expectedTurnId: this.turnId,
      input: [{ type: "text", text }],
    });
    this.unread.push(text);
  }

  unreadMessages() {
    return this.unread;
  }

  answer(askId: string, allow: boolean) {
    if (!this.asks.has(askId)) return;
    this.calls.reply(this.asks.get(askId), { decision: allow ? "accept" : "decline" });
    this.asks.delete(askId);
  }

  interrupt() {
    this.stopped = true;
    if (!this.asked) return this.on.done("aborted");
    if (!this.turnId) return;
    this.calls
      .call("turn/interrupt", { threadId: this.threadId, turnId: this.turnId })
      .catch(() => {});
  }

  receive(msg: Raw) {
    if (this.calls.settle(msg)) return;
    const params = record(msg.params);
    // Codex can start agents of its own on other threads
    if (params.threadId && this.threadId && params.threadId !== this.threadId) {
      if (msg.id !== undefined) this.calls.refuse(msg.id, "Not supported");
      return;
    }
    if (msg.id !== undefined) {
      const command = msg.method === "item/commandExecution/requestApproval";
      if (!command && msg.method !== "item/fileChange/requestApproval") {
        return this.calls.refuse(msg.id, "Not supported");
      }
      const askId = `codex:${String(msg.id)}`;
      this.asks.set(askId, msg.id);
      const title = str(params.reason);
      if (command) {
        this.on.ask(askId, { kind: "command", title, detail: plainCommand(str(params.command)) || title || "a command" });
      } else {
        const paths = [...(this.changes.get(str(params.itemId)) ?? []), str(params.grantRoot)].filter(Boolean);
        this.on.ask(askId, { kind: "edit", title, detail: "", paths });
      }
      return;
    }
    const item = record(params.item);
    switch (msg.method) {
      case "turn/started":
        this.turnId = str(record(params.turn).id);
        break;
      case "serverRequest/resolved": {
        const askId = `codex:${String(params.requestId)}`;
        if (this.asks.delete(askId)) this.on.askGone(askId);
        break;
      }
      case "item/agentMessage/delta":
        this.streamed.add(str(params.itemId));
        this.on.text(str(params.delta));
        break;
      case "item/started": {
        const use = codexTool(item);
        if (item.type === "fileChange") {
          const paths = list(item.changes).flatMap((c) => [str(c.path), str(record(c.kind).move_path)]);
          this.changes.set(str(item.id), paths.filter(Boolean));
        } else if (item.type === "userMessage") {
          const read = this.unread.indexOf(list(item.content).map((c) => str(c.text)).join(""));
          if (read >= 0) this.unread.splice(read, 1);
        }
        if (use) this.on.tool(str(item.id), use);
        break;
      }
      case "item/completed": {
        const use = codexTool(item);
        if (use) {
          this.on.tool(str(item.id), use);
          this.on.toolDone(str(item.id), codexResult(item));
        } else if (item.type === "agentMessage") {
          // Each message is a paragraph of its own
          this.on.text(`${this.streamed.has(str(item.id)) ? "" : str(item.text)}\n\n`);
        }
        break;
      }
      case "thread/tokenUsage/updated": {
        const used = (of: unknown) => ({
          input: num(record(of).inputTokens) - num(record(of).cachedInputTokens),
          output: num(record(of).outputTokens),
        });
        const usage = record(params.tokenUsage);
        const total = used(usage.total);
        if (!this.turnId) {
          // Where the conversation it goes on with had ended
          this.before = total;
          break;
        }
        const last = used(usage.last ?? usage.total);
        this.before ??= { input: total.input - last.input, output: total.output - last.output };
        this.on.usage({
          input: total.input - this.before.input,
          output: total.output - this.before.output,
        });
        break;
      }
      case "error":
        this.lastError = str(record(params.error).message);
        if (params.willRetry === true) this.on.note(`Trying again: ${this.lastError}`);
        break;
      case "turn/completed": {
        const turn = record(params.turn);
        if (turn.status === "completed") this.on.done("completed");
        else if (turn.status === "interrupted") this.on.done("aborted");
        else {
          const error = str(record(turn.error).message) || this.lastError;
          this.on.done("failed", error || "Codex gave no reason.");
        }
        break;
      }
    }
  }
}

/** The command itself, without the shell Codex runs it in. */
export function plainCommand(command: string): string {
  const m = command.match(
    /^(?:"[^"]*?|\S*?)\b(?:powershell|pwsh|cmd|bash|zsh|sh)(?:\.exe)?"?\s+(?:-NoProfile\s+)?(?:-Command|-lc|-c|\/c)\s+([\s\S]+)$/i
  );
  if (!m) return command;
  const inner = m[1].trim();
  const quote = inner[0];
  return (quote === "'" || quote === '"') && inner.length > 1 && inner.endsWith(quote)
    ? inner.slice(1, -1)
    : inner;
}

function codexTool(item: Raw): ToolUse | null {
  switch (item.type) {
    case "commandExecution":
      return { name: "bash", args: { command: plainCommand(str(item.command)) } };
    case "fileChange":
      return { name: "edit", args: { path: list(item.changes).map((c) => str(c.path)).join(", ") } };
    case "mcpToolCall":
      return { name: `${str(item.server)}/${str(item.tool)}`, args: record(item.arguments) };
    case "webSearch":
      return { name: "web_search", args: { query: str(item.query) } };
    case "imageView":
      return { name: "read", args: { path: str(item.path) } };
    default:
      return null;
  }
}

function codexResult(item: Raw): { output: string; isError: boolean } {
  const isError = item.status === "failed" || item.status === "declined";
  const output =
    str(item.aggregatedOutput) ||
    list(item.changes).map((c) => str(c.diff)).filter(Boolean).join("\n") ||
    str(record(item.error).message) ||
    (item.status === "declined" ? "Not allowed" : "");
  return { output: clip(output), isError };
}

/** Anthropic's `claude` in its print mode, with messages in and out as JSON lines. */
export class ClaudeProgram implements Program {
  /** Sent and not picked up yet: each could be answered in the running turn or in one more. */
  private unread: string[] = [];
  /** Whether it confirms what it has read, which its first message shows. */
  private confirms = false;
  private streamed = false;

  constructor(
    private send: Send,
    private on: ProgramEvents
  ) {}

  start(prompt: string) {
    this.write(prompt, "");
  }

  private write(text: string, unread = text) {
    this.unread.push(unread);
    this.send({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null });
  }

  async message(text: string) {
    this.write(text);
  }

  /** Without its task, which is sent again anyway unless it has begun. */
  unreadMessages() {
    return this.unread.filter(Boolean);
  }

  /** It decides by its permission mode alone and never asks here. */
  answer() {}

  /** There is no documented way to interrupt it other than ending the program. */
  interrupt() {
    this.on.done("aborted");
  }

  receive(msg: Raw) {
    // What its own subagents say
    if (msg.parent_tool_use_id) return;
    const content = list(record(msg.message).content);
    switch (msg.type) {
      case "system":
        if (msg.subtype === "init") this.on.session(str(msg.session_id));
        break;
      case "stream_event": {
        const event = record(msg.event);
        const delta = record(event.delta);
        if (event.type !== "content_block_delta") break;
        if (delta.type === "text_delta") {
          this.streamed = true;
          this.on.text(str(delta.text));
        } else if (delta.type === "thinking_delta") this.on.thinking(str(delta.thinking));
        break;
      }
      case "assistant":
        for (const block of content) {
          if (block.type === "text" && !this.streamed) this.on.text(str(block.text));
          if (block.type === "tool_use") this.on.tool(str(block.id), claudeTool(block));
        }
        this.streamed = false;
        break;
      case "user":
        if (msg.isReplay === true) {
          this.confirms = true;
          this.unread.shift();
          break;
        }
        for (const block of content) {
          if (block.type !== "tool_result") continue;
          const output =
            str(block.content) ||
            list(block.content).map((c) => str(c.text)).filter(Boolean).join("\n");
          this.on.toolDone(str(block.tool_use_id), {
            output: clip(output),
            isError: block.is_error === true,
          });
        }
        break;
      case "result": {
        const usage = record(msg.usage);
        this.on.usage({
          input: num(usage.input_tokens) + num(usage.cache_creation_input_tokens),
          output: num(usage.output_tokens),
          cost: num(msg.total_cost_usd),
        });
        if (msg.is_error === true) {
          this.on.done("failed", str(msg.result) || str(msg.subtype) || "Claude gave no reason.");
        } else if (this.unread.length === 0 || !this.confirms) this.on.done("completed");
        break;
      }
    }
  }
}

function claudeTool(block: Raw): ToolUse {
  const input = record(block.input);
  const path = str(input.file_path);
  switch (block.name) {
    case "Read":
      return { name: "read", args: { path } };
    case "Write":
      return { name: "write", args: { path, content: clip(str(input.content)) } };
    case "Edit":
      return { name: "edit", args: { path } };
    case "Bash":
      return { name: "bash", args: { command: str(input.command) } };
    case "Grep":
    case "Glob":
      return { name: str(block.name).toLowerCase(), args: input };
    default:
      return { name: str(block.name) || "tool", args: input };
  }
}

export function openProgram(
  kind: LocalKind,
  send: Send,
  on: ProgramEvents,
  opts: ProgramOptions
): Program {
  if (kind === "agy") return new AgyProgram(send, on, opts);
  if (kind === "codex") return new CodexProgram(send, on, opts);
  return new ClaudeProgram(send, on);
}
