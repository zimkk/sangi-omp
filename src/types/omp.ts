import type { PickedElement } from "../lib/browser";

export interface OmpDetectResult {
  found: boolean;
  path: string | null;
  version: string | null;
  compatible?: boolean;
  minVersion?: string;
  recommendedVersion?: string;
  error: string | null;
}

export interface OmpInstallLogPayload {
  line: string;
  stream: "info" | "stdout" | "stderr" | string;
}

export interface OmpStartOptions {
  instanceId: string;
  cwd: string;
  ompPath?: string;
  resume?: string;
  model?: string;
  smol?: string;
  slow?: string;
  plan?: string;
  preset?: string;
  thinking?: string;
  noLsp?: boolean;
  noPty?: boolean;
  offline?: boolean;
  profile?: string;
  approvalMode?: "always-ask" | "always-ask-cached" | "write" | "yolo";
  importFrom?: "claude" | "codex" | "agy";
  extraEnv?: Record<string, string>;
  addDirs?: string[];
  maxCost?: number;
  /** Contents of an omp config overlay for this session only. */
  configOverlay?: string;
  /** Agents this session's lead can start, on top of omp's own. */
  agents?: SessionAgent[];
  /** Added to the lead's system prompt. */
  teamBrief?: string;
}

/** An omp agent definition: `content` is its Markdown file. */
export interface SessionAgent {
  name: string;
  content: string;
}

/** An agent the user set up for the lead to give work to. */
export interface TeamMember {
  id: string;
  name: string;
  /** What it is good at. The lead reads this to decide who gets a job. */
  role: string;
  /** "provider/model" */
  model: string;
  /** Empty follows omp. */
  thinking: string;
  /** Can read and run commands, but not edit files. */
  readOnly: boolean;
  /** How it should work, for itself only. */
  instructions: string;
}

export type PermissionMode = "ask" | "plan" | "auto_edits" | "yolo";

export interface ImageAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  /** Empty when there is no picture, only what is known about `element`. */
  base64: string;
  /** What the user pointed at in the browser, which goes to the agent with the message. */
  element?: PickedElement;
}

export interface QueuedPrompt {
  id: string;
  text: string;
  /** omp delivers steering messages mid-run and follow-ups once the run finishes. */
  queue: "steering" | "followUp";
}

export interface SessionCheckpoint {
  id: string;
  turnIndex: number;
  label: string;
  timestamp: number;
}

export interface PromptWorkflow {
  id: string;
  name: string;
  description: string;
  prompt: string;
  builtin?: boolean;
}

export interface ModelCost {
  input: number;
  output: number;
  cacheRead?: number;
  cacheWrite?: number;
}

export interface ModelInfo {
  id: string;
  name?: string;
  provider: string;
  contextWindow?: number;
  maxTokens?: number;
  reasoning?: boolean;
  cost?: ModelCost;
  tps?: number;
  thinking?: {
    efforts?: string[];
    mode?: string;
  };
}

/** A row of omp's `get_model_picker`, in omp's own ranking. */
export interface ModelPickerRow {
  provider: string;
  id: string;
  name?: string;
  roles?: Array<{ role: string; label?: string; auto?: boolean }>;
  thinking?: string[];
  current?: boolean;
}

export interface SlashSubcommand {
  name: string;
  description: string;
  usage?: string;
}

export interface SlashCommand {
  name: string;
  aliases?: string[];
  description: string;
  input?: { hint?: string };
  subcommands?: SlashSubcommand[];
  source?: string;
}

export interface TodoTask {
  id?: string;
  content?: string;
  title?: string;
  status?: string;
}

export interface TodoPhase {
  id?: string;
  name?: string;
  title?: string;
  tasks?: TodoTask[];
}

export interface OmpSessionState {
  model?: ModelInfo | null;
  thinkingLevel?: string;
  configuredThinkingLevel?: string;
  thinkingLevels?: string[];
  isStreaming?: boolean;
  isCompacting?: boolean;
  sessionId?: string;
  sessionFile?: string;
  planModeEnabled?: boolean;
  sessionName?: string | null;
  autoCompactionEnabled?: boolean;
  queuedMessageCount?: number;
  todoPhases?: TodoPhase[];
  fastModeEnabled?: boolean;
  slowModeEnabled?: boolean;
  messageCount?: number;
  /** Whether omp offers the lead its tool for starting agents; undefined while unknown. */
  canStartAgents?: boolean;
}

export interface SessionStats {
  sessionId?: string;
  userMessages: number;
  assistantMessages: number;
  toolCalls: number;
  toolResults: number;
  totalMessages: number;
  tokens: {
    input: number;
    output: number;
    reasoning: number;
    cacheRead: number;
    cacheWrite: number;
    total: number;
  };
  cost: number;
  contextUsage?: {
    tokens: number;
    contextWindow: number;
    percent: number;
  };
}

export interface SavedSessionSummary {
  id: string;
  path: string;
  title: string;
  cwd: string | null;
  updatedAt: number;
  messageCount: number;
  model: string | null;
}

export interface WorkspaceFileEntry {
  relativePath: string;
  name: string;
  isDir: boolean;
  size: number;
}

export interface FileContentResult {
  relativePath: string;
  content: string;
  lineCount: number;
  truncated: boolean;
}

export interface GitFileChange {
  path: string;
  status: "modified" | "added" | "deleted" | "renamed" | "untracked" | string;
  staged: boolean;
  unstaged?: boolean;
  additions: number;
  deletions: number;
}

export interface GitCommitSummary {
  sha: string;
  subject: string;
  author: string;
  relativeTime: string;
}

export interface GitBranchInfo {
  name: string;
  current: boolean;
}

export interface GitStatusResult {
  isGitRepo: boolean;
  branch: string | null;
  ahead: number;
  behind: number;
  files: GitFileChange[];
  /** Why git could not answer; null when the folder is simply not a repository. */
  error?: string | null;
}

export interface GitWorktreeInfo {
  path: string;
  head: string | null;
  branch: string | null;
  isMain: boolean;
  isBare: boolean;
}

export interface McpServerEntry {
  name: string;
  scope: "project" | "user" | "claude" | string;
  transport: "stdio" | "http" | string;
  command: string | null;
  args: string[];
  url: string | null;
  envKeys: string[];
  enabled: boolean;
  sourceFile: string;
}

export interface McpServerUpsert {
  name: string;
  scope: "project" | "user";
  transport: "stdio" | "http";
  command: string | null;
  args: string[];
  url: string | null;
  env: Record<string, string>;
  enabled: boolean;
}

export interface SkillInfo {
  name: string;
  description: string;
  scope: string;
  path: string;
  content: string;
}

export interface InstructionDoc {
  name: string;
  relativePath: string;
  exists: boolean;
  content: string;
}

export interface ArtifactDoc {
  title: string;
  relativePath: string;
  kind: "plan" | "todo" | "rules" | "artifact" | string;
  updatedAt: number;
  content: string;
}

/** How sessions are set up, so that asking the engine gives the same answer as in a session. */
export interface ProviderSetup {
  ompPath: string | null;
  profile: string | null;
  extraEnv: Record<string, string>;
  cwd: string | null;
}

export interface ConnectedProvider {
  provider: string;
  /** How many models it has. */
  count: number;
  /** "provider/model" of the first one. */
  selector: string;
}

/** What the engine and this computer have to say about providers. Never a key. */
export interface ProviderScan {
  engineFound: boolean;
  error: string | null;
  /** All that the engine can sign in to. */
  offered: Array<{ id: string; name: string }>;
  /** Those it has models of right now. */
  models: ConnectedProvider[];
  /** Names of the variables for providers that are set. */
  variables: string[];
  programs: string[];
  /** Providers another program here is signed in to. */
  signedIn: string[];
  /** Providers OpenCode is connected to, by its own names. */
  openCode: string[];
  servers: Array<{ id: string; address: string; models: number }>;
  /** Servers the user has added. */
  added: string[];
  /** Providers the engine is told not to use, whatever it is signed in to. */
  switchedOff: string[];
}

export interface ToolCallItem {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  status: "running" | "success" | "error";
  output: string;
  diff?: string;
  images?: Array<{ name: string; dataUrl: string }>;
  reloadImages?: boolean;
  startedAt: number;
  finishedAt?: number;
}

export interface ExtensionUiRequest {
  id: string;
  method: string;
  title?: string;
  message?: string;
  placeholder?: string;
  defaultValue?: string;
  options?: Array<string | { label: string; value: string; description?: string }>;
  html?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  raw: Record<string, unknown>;
}

export type ChatEntry =
  | {
      id: string;
      kind: "user";
      text: string;
      images?: Array<{ name: string; dataUrl: string }>;
      checkpointId?: string;
      /** Handled by the app or omp itself (`!bash`, `/model`), so never sent to the model. */
      local?: boolean;
      /** Shown on send; omp's own copy of the message has not arrived yet. */
      awaitingEcho?: boolean;
      timestamp: number;
    }
  | {
      id: string;
      kind: "assistant";
      text: string;
      thinking: string;
      thinkingDurationMs?: number;
      toolCalls: ToolCallItem[];
      isStreaming: boolean;
      modelName?: string;
      timestamp: number;
    }
  | {
      id: string;
      kind: "command_output";
      command?: string;
      text: string;
      isError?: boolean;
      timestamp: number;
    }
  | {
      id: string;
      kind: "system_notice";
      text: string;
      level: "info" | "warn" | "error";
      timestamp: number;
    };

export interface RpcLogEntry {
  id: string;
  direction: "in" | "out" | "stderr";
  timestamp: number;
  summary: string;
  raw: string;
}

/** The providers' own command-line programs, which can run an agent instead of omp. */
export type LocalKind = "agy" | "claude" | "codex";

/** An agent that a session's main agent started, on its own model. */
export interface Subagent {
  id: string;
  agent: string;
  description?: string;
  assignment?: string;
  /** omp's own word: running, pending, completed, failed, aborted… */
  status: string;
  model?: string;
  /** The model that was asked for, when omp fell back to another one. */
  askedModel?: string;
  /** What it is doing now. */
  activity?: string;
  toolCount: number;
  tokens: number;
  cost: number;
  /** Of its earlier runs, when it was started more than once. */
  earlier?: { tokens: number; cost: number };
  durationMs?: number;
  /** Waiting for its provider, for example because of a rate limit. */
  retry?: { attempt: number; maxAttempts: number; until: number; message: string };
  error?: string;
  /** The `task` call that started it, and its place in that call. */
  toolCallId?: string;
  index?: number;
  startedAt: number;
  endedAt?: number;
  /** Set when its provider's own program runs it, with what it takes to go on with it. */
  local?: LocalRun;
}

export interface LocalRun {
  kind: LocalKind;
  /** The program's own ID of the conversation. */
  sessionId?: string;
  effort?: string;
  readOnly: boolean;
  /** The agent it took over from, because omp could not run that one. */
  replaces?: string;
}

/** What the agent whose chat is open is writing right now. */
export interface LiveAgent {
  id: string;
  /** Its unfinished message, as omp sends it. */
  message: Record<string, unknown> | null;
  /** Goes up whenever the agent's transcript has something new. */
  version: number;
}

/** One subagent's part of a plan drawn in the flow designer. */
export interface FlowStep {
  id: string;
  name: string;
  task: string;
  /** ID of the team member that does it. */
  member?: string;
  /** "provider/model"; without a member or a model omp chooses. */
  model?: string;
  x?: number;
  y?: number;
}

export interface FlowPlan {
  goal: string;
  /** "provider/model" of the agent in charge; empty is the default for new sessions. */
  lead?: string;
  steps: FlowStep[];
  /** `to` runs after `from`. */
  edges: Array<{ from: string; to: string }>;
}

/** What a worktree session changed since its branch left the main checkout. */
export interface WorktreeReview {
  path: string;
  branch: string | null;
  mainPath: string;
  mainBranch: string | null;
  files: GitFileChange[];
}

export interface WorktreeMergeResult {
  merged: boolean;
  conflicts: string[];
}

export interface ProjectInstructions {
  /** Relative to the project, with forward slashes. */
  path: string;
  content: string;
  exists: boolean;
}

export interface SessionTab {
  /** Changes when this tab is reused for a different conversation. */
  mcpId?: string;
  composerDraft?: string;
  composerImages?: ImageAttachment[];
  lastRewind?: string;
  /** What Sangi had added to a first message that was taken back, to add it again. */
  noteBack?: string;
  id: string; // also used as omp instanceId
  title: string;
  cwd: string;
  isWorktree?: boolean;
  /** Folders this session works in besides `cwd`. */
  extraDirs: string[];
  subagents: Subagent[];
  liveAgent?: LiveAgent;
  /** The lead has ended its turn and goes on once an agent reports back. */
  awaitingAgents?: boolean;
  /** When the run going on now began. */
  workingSince?: number;
  /** How long the run that ended last took, in milliseconds. */
  workedFor?: number;
  /** The main checkout when `cwd` is in a git worktree, else `cwd`. */
  projectRoot?: string;
  /** Branch the worktree of this session will start from; the checked out one by default. */
  worktreeBase?: string;
  /** omp was started with the project's memory. */
  memory?: boolean;
  /** Set for a session in a linked worktree. */
  review: WorktreeReview | null;
  /** All of it is in the main checkout, and nothing new since. */
  merged?: boolean;
  /** The key of the project whose plan this chat writes with the user. */
  planFor?: string;
  /** Sessions with the same group are attempts at one task. */
  group?: string;
  /** Finished a run the user has not looked at yet. */
  unread?: boolean;
  /** The plan this session was started to run. */
  flow?: FlowPlan;
  /** Models its subagents may use besides those of the team. */
  extraModels?: string[];
  /** The team this session was started with. */
  team: TeamMember[];
  connectionStatus: "disconnected" | "connecting" | "ready" | "error";
  connectionError: string | null;
  ompState: OmpSessionState;
  sessionStats: SessionStats | null;
  availableModels: ModelInfo[];
  modelRows: ModelPickerRow[];
  recentModelCount: number;
  /** Selector of the model being switched to, until omp confirms. */
  switchingModel: string | null;
  availableCommands: SlashCommand[];
  todoPhases: TodoPhase[];
  gitStatus: GitStatusResult;
  entries: ChatEntry[];
  pendingUiRequests: ExtensionUiRequest[];
  queuedPrompts: QueuedPrompt[];
  permissionMode: PermissionMode;
  rpcLog: RpcLogEntry[];
}

export type ThemePreference = "dark" | "light" | "system";
export type BrandAccent = "ember" | "amber" | "jade" | "cobalt" | "mono";
export type WatermarkIntensity = "subtle" | "balanced" | "vivid";

export interface AppSettings {
  // Harness & Developer
  ompPath: string;
  noLsp: boolean;
  noPty: boolean;
  offline: boolean;
  profile: string;
  /** "provider/model" new sessions start on; empty leaves the choice to omp. */
  defaultModel: string;
  /** Agents every new session's lead can give work to. */
  team: TeamMember[];
  /** Lets agents start agents of their own. */
  nestedAgents: boolean;
  /** Subagents that may work at once in a session; 0 leaves it to omp. */
  maxAgents: number;
  /** USD a session may spend, subagents included; 0 is no limit. */
  maxCost: number;
  /** Alerts when a session in the background finishes or needs an answer. */
  notifications: boolean;
  autoCheckUpdates: boolean;
  /** Gives the lead tools for the browser pane. */
  browserTools: boolean;
  /** Sites agents may use in the browser without asking. */
  browserSites: string[];
  /** Where sign-in pages open: the id of a browser, "sangi", or empty to be asked. */
  signInBrowser: string;
  /** The same for links in chats and terminals. */
  linkBrowser: string;
  smolModel: string;
  slowModel: string;
  planModel: string;
  preset: string;
  defaultThinking: string;
  extraEnvText: string;

  // Appearance & Brand
  themePreference: ThemePreference;
  brandAccent: BrandAccent;
  watermarkEnabled: boolean;
  watermarkAnimated: boolean;
  watermarkIntensity: WatermarkIntensity;
  chatFontSize: number;
  codeFontSize: number;
  messageDensity: "comfortable" | "compact";

  // General & Permissions
  defaultPermissionMode: PermissionMode;
  sendWithCmdEnter: boolean;

  // Terminal
  terminalCursorStyle: "bar" | "block" | "underline";
  terminalCursorBlink: boolean;
  terminalFontSize: number;
  terminalShowBanner: boolean;
  /** On a Mac, where Option otherwise types accents and symbols. */
  terminalOptionAsMeta: boolean;
}
