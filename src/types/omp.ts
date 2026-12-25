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
}

export type PermissionMode = "ask" | "plan" | "auto_edits" | "yolo";

export interface ImageAttachment {
  id: string;
  name: string;
  mimeType: string;
  dataUrl: string;
  base64: string;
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

export interface AuthenticatedProviderSummary {
  provider: string;
  modelCount: number;
  sampleModels: string[];
  defaultSelector: string | null;
}

export interface LocalCliInfo {
  name: string;
  found: boolean;
  path: string | null;
}

export interface ProvidersStatusResult {
  ompFound: boolean;
  totalModels: number;
  providers: AuthenticatedProviderSummary[];
  localClis: LocalCliInfo[];
  modelsYmlPath: string | null;
  modelsYmlExists: boolean;
}

export interface LocalLlmServerInfo {
  id: string;
  name: string;
  baseUrl: string;
  reachable: boolean;
  models: string[];
}

export interface LocalProviderRegistration {
  providerId: string;
  baseUrl: string;
  apiKey: string;
  models: string[];
  contextWindow?: number;
  maxTokens?: number;
}

export interface DetectedAgentInfo {
  id: string;
  name: string;
  kind: "subscription" | "local_llm" | string;
  installed: boolean;
  signedInLocally: boolean;
  linkedInOmp: boolean;
  modelCount: number;
  defaultSelector: string | null;
  ompLoginProvider: string | null;
  importSource: "claude" | "codex" | "agy" | null;
  binaryPath: string | null;
  statusSummary: string;
  localBaseUrl: string | null;
  localModels: string[];
}

export interface ToolCallItem {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  status: "running" | "success" | "error";
  output: string;
  diff?: string;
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

export interface SessionTab {
  id: string; // also used as omp instanceId
  title: string;
  cwd: string;
  isWorktree?: boolean;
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
  autoCheckUpdates: boolean;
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
}
