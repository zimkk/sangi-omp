export interface OmpDetectResult {
  found: boolean;
  path: string | null;
  version: string | null;
  error: string | null;
}

export interface OmpStartOptions {
  instanceId: string;
  cwd: string;
  ompPath?: string;
  resume?: string;
  model?: string;
  thinking?: string;
  noLsp?: boolean;
  profile?: string;
  extraEnv?: Record<string, string>;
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
  additions: number;
  deletions: number;
}

export interface GitStatusResult {
  isGitRepo: boolean;
  branch: string | null;
  ahead: number;
  behind: number;
  files: GitFileChange[];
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

export interface AppSettings {
  ompPath: string;
  noLsp: boolean;
  profile: string;
  extraEnvText: string;
}
