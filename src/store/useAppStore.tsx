import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  deleteSavedSession,
  exportSessionToDisk,
  getDefaultWorkspaceDir,
  getGitStatus,
  gitCreateWorktree,
  listSavedSessions,
  ompDetect,
  ompSendRpc,
  ompStartSession,
  ompStopSession,
  pickWorkspaceFolder,
  subscribeOmpEvents,
  writeWorkspaceFile,
} from "../lib/tauri";
import { parseExtraEnv } from "../lib/format";
import type {
  AppSettings,
  ChatEntry,
  ExtensionUiRequest,
  GitStatusResult,
  ImageAttachment,
  ModelInfo,
  OmpDetectResult,
  OmpSessionState,
  PermissionMode,
  PromptWorkflow,
  QueuedPrompt,
  RpcLogEntry,
  SavedSessionSummary,
  SessionCheckpoint,
  SessionStats,
  SessionTab,
  SlashCommand,
  TodoPhase,
  ToolCallItem,
} from "../types/omp";

const STORAGE_WORKSPACES = "sangi_omj_workspaces_v1";
const STORAGE_ACTIVE_WORKSPACE = "sangi_omj_active_workspace_v1";
const STORAGE_THEME = "sangi_omj_theme_v1";
const STORAGE_SETTINGS = "sangi_omj_settings_v2";
const STORAGE_PINNED = "sangi_omj_pinned_sessions_v1";
const STORAGE_WORKFLOWS = "sangi_omj_workflows_v1";

const DEFAULT_SETTINGS: AppSettings = {
  ompPath: "",
  noLsp: false,
  noPty: false,
  offline: false,
  profile: "",
  smolModel: "",
  slowModel: "",
  planModel: "",
  preset: "",
  defaultThinking: "",
  extraEnvText: "",
  themePreference: "dark",
  brandAccent: "ember",
  watermarkEnabled: true,
  watermarkAnimated: true,
  watermarkIntensity: "balanced",
  chatFontSize: 14.5,
  codeFontSize: 12.5,
  messageDensity: "comfortable",
  defaultPermissionMode: "ask",
  sendWithCmdEnter: false,
  terminalCursorStyle: "bar",
  terminalCursorBlink: true,
  terminalFontSize: 12.5,
  terminalShowBanner: true,
};

const BUILTIN_WORKFLOWS: PromptWorkflow[] = [
  {
    id: "wf-plan",
    name: "Implementation Plan",
    description: "Explore codebase & write a structured PLAN.md before editing",
    prompt:
      "Explore the relevant files in this repository and write a concise, concrete implementation plan in PLAN.md covering architecture, files to modify, edge cases, and verification steps. Do not modify application code until I approve.",
    builtin: true,
  },
  {
    id: "wf-review",
    name: "Deep Code Review",
    description: "Audit git diff for bugs, race conditions & security issues",
    prompt:
      "Inspect the uncommitted git diff thoroughly. Identify real bugs, edge cases, race conditions, type/API mismatches, and security risks with exact file/line references and concrete fixes.",
    builtin: true,
  },
  {
    id: "wf-fix-ci",
    name: "Green Build & Tests",
    description: "Run typecheck/build/tests and fix failures cleanly",
    prompt:
      "Run the project's build, typecheck, and test commands. Diagnose every failure from root cause, apply clean minimal fixes, and re-run until green.",
    builtin: true,
  },
  {
    id: "wf-security",
    name: "Security & Secrets Audit",
    description: "Scan for vulnerabilities, injection risks & exposed secrets",
    prompt:
      "Audit this codebase for security issues: command/SQL/XSS injection, path traversal, unsafe deserialization, auth bypasses, and leaked credentials. Summarize findings by severity.",
    builtin: true,
  },
  {
    id: "wf-init-agents",
    name: "Generate AGENTS.md",
    description: "Create repository guide & coding rules via /init",
    prompt: "/init",
    builtin: true,
  },
];

const EMPTY_GIT: GitStatusResult = {
  isGitRepo: false,
  branch: null,
  ahead: 0,
  behind: 0,
  files: [],
};

function makeId(prefix = "id"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function createEmptyTab(cwd: string, title = "New session", isWorktree = false): SessionTab {
  return {
    id: makeId("tab"),
    title,
    cwd,
    isWorktree,
    connectionStatus: "disconnected",
    connectionError: null,
    ompState: {},
    sessionStats: null,
    availableModels: [],
    availableCommands: [],
    todoPhases: [],
    gitStatus: EMPTY_GIT,
    entries: [],
    pendingUiRequests: [],
    checkpoints: [],
    queuedPrompts: [],
    permissionMode: "ask",
    rpcLog: [],
  };
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === "string") return block;
        if (block && typeof block === "object") {
          const b = block as Record<string, unknown>;
          if (b.type === "text" && typeof b.text === "string") return b.text;
        }
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function extractThinking(content: unknown): string {
  if (!Array.isArray(content)) return "";
  return content
    .map((block) => {
      if (block && typeof block === "object") {
        const b = block as Record<string, unknown>;
        if (b.type === "thinking") {
          if (typeof b.thinking === "string") return b.thinking;
          if (typeof b.text === "string") return b.text;
        }
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}

function looksLikeDiff(text: string): boolean {
  return (
    text.includes("@@ ") &&
    (text.includes("\n+") ||
      text.includes("\n-") ||
      text.startsWith("--- ") ||
      text.startsWith("diff --git "))
  );
}

function extractToolOutputAndDiff(result: unknown): { output: string; diff?: string } {
  if (typeof result === "string") {
    return {
      output: result,
      diff: looksLikeDiff(result) ? result : undefined,
    };
  }
  if (!result || typeof result !== "object") {
    return { output: "" };
  }
  const obj = result as Record<string, unknown>;
  let diff: string | undefined;
  if (typeof obj.diff === "string" && obj.diff.trim()) {
    diff = obj.diff;
  } else if (obj.details && typeof obj.details === "object") {
    const details = obj.details as Record<string, unknown>;
    if (typeof details.diff === "string" && details.diff.trim()) {
      diff = details.diff;
    }
  }

  let output = "";
  if (typeof obj.output === "string") {
    output = obj.output;
  } else if (obj.content !== undefined) {
    output = extractText(obj.content);
  } else if (typeof obj.text === "string") {
    output = obj.text;
  } else {
    try {
      output = JSON.stringify(obj, null, 2);
    } catch {
      output = String(obj);
    }
  }

  if (!diff && looksLikeDiff(output)) {
    diff = output;
  }
  return { output, diff };
}

function hydrateHistoryMessages(messages: unknown[]): ChatEntry[] {
  const entries: ChatEntry[] = [];
  const toolIndex = new Map<string, { entryIdx: number; toolIdx: number }>();

  for (const raw of messages) {
    if (!raw || typeof raw !== "object") continue;
    const msg = raw as Record<string, unknown>;
    const role = String(msg.role ?? "");
    const ts = typeof msg.timestamp === "number" ? msg.timestamp : Date.now();

    if (role === "user") {
      const text = extractText(msg.content);
      if (text.trim()) {
        entries.push({ id: makeId("u"), kind: "user", text, timestamp: ts });
      }
    } else if (role === "assistant") {
      const text = extractText(msg.content);
      const thinking = extractThinking(msg.content);
      const toolCalls: ToolCallItem[] = [];

      if (Array.isArray(msg.content)) {
        for (const block of msg.content) {
          if (block && typeof block === "object") {
            const b = block as Record<string, unknown>;
            if (b.type === "toolCall" || b.type === "tool_use") {
              const tid = String(b.id ?? makeId("tc"));
              toolCalls.push({
                id: tid,
                toolName: String(b.name ?? "tool"),
                args: (b.arguments ?? b.input ?? {}) as Record<string, unknown>,
                status: "success",
                output: "",
                startedAt: ts,
                finishedAt: ts,
              });
            }
          }
        }
      }

      const entryIdx = entries.length;
      entries.push({
        id: makeId("a"),
        kind: "assistant",
        text,
        thinking,
        toolCalls,
        isStreaming: false,
        modelName: typeof msg.model === "string" ? msg.model : undefined,
        timestamp: ts,
      });
      toolCalls.forEach((tc, toolIdx) => {
        toolIndex.set(tc.id, { entryIdx, toolIdx });
      });
    } else if (role === "toolResult" || role === "tool") {
      const tid = String(msg.toolCallId ?? msg.tool_use_id ?? "");
      const loc = toolIndex.get(tid);
      if (loc) {
        const entry = entries[loc.entryIdx];
        if (entry && entry.kind === "assistant") {
          const tc = entry.toolCalls[loc.toolIdx];
          if (tc) {
            const { output, diff } = extractToolOutputAndDiff(msg);
            tc.output = output;
            tc.diff = diff;
            tc.status = msg.isError ? "error" : "success";
          }
        }
      }
    }
  }
  return entries;
}

export type InspectorTab = "changes" | "plan" | "files" | "session";
export type SettingsSection =
  | "general"
  | "appearance"
  | "terminal"
  | "accounts"
  | "permissions"
  | "memory"
  | "mcp"
  | "skills"
  | "worktrees"
  | "developer"
  | "shortcuts"
  | "about";

export interface AppContextValue {
  theme: "dark" | "light";
  toggleTheme: () => void;
  sidebarOpen: boolean;
  setSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  inspectorOpen: boolean;
  setInspectorOpen: React.Dispatch<React.SetStateAction<boolean>>;
  inspectorTab: InspectorTab;
  setInspectorTab: React.Dispatch<React.SetStateAction<InspectorTab>>;
  terminalOpen: boolean;
  setTerminalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  settingsOpen: boolean;
  setSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  settingsSection: SettingsSection;
  setSettingsSection: React.Dispatch<React.SetStateAction<SettingsSection>>;
  openSettings: (section?: SettingsSection) => void;
  commandPaletteOpen: boolean;
  setCommandPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;

  settings: AppSettings;
  updateSettings: (next: AppSettings) => void;
  ompDetectInfo: OmpDetectResult | null;

  // Multi-tab state
  tabs: SessionTab[];
  activeTabId: string;
  activeTab: SessionTab;
  switchTab: (tabId: string) => void;
  openNewTab: (
    cwdOverride?: string,
    opts?: {
      title?: string;
      resumePath?: string;
      isWorktree?: boolean;
      importFrom?: "claude" | "codex" | "agy";
    }
  ) => Promise<void>;
  closeTab: (tabId: string) => Promise<void>;
  createWorktreeAndOpenTab: (branchName: string) => Promise<string>;

  // Workspaces
  workspaces: string[];
  activeWorkspace: string;
  selectWorkspace: (path: string) => Promise<void>;
  addWorkspaceViaDialog: () => Promise<void>;
  removeWorkspace: (path: string) => void;

  // Saved sessions & pins
  savedSessions: SavedSessionSummary[];
  pinnedSessions: string[];
  togglePinSession: (path: string) => void;
  deleteSession: (path: string) => Promise<void>;
  refreshSessions: () => Promise<void>;

  // Active tab convenience projections
  activeSessionTitle: string;
  connectionStatus: SessionTab["connectionStatus"];
  connectionError: string | null;
  ompState: OmpSessionState;
  sessionStats: SessionStats | null;
  availableModels: ModelInfo[];
  availableCommands: SlashCommand[];
  todoPhases: TodoPhase[];
  gitStatus: GitStatusResult;
  entries: ChatEntry[];
  pendingUiRequests: ExtensionUiRequest[];
  checkpoints: SessionCheckpoint[];
  queuedPrompts: QueuedPrompt[];
  permissionMode: PermissionMode;
  rpcLog: RpcLogEntry[];

  // Workflows
  workflows: PromptWorkflow[];
  addWorkflow: (wf: Omit<PromptWorkflow, "id">) => void;
  deleteWorkflow: (id: string) => void;

  // Composer & actions
  composerDraft: string;
  setComposerDraft: React.Dispatch<React.SetStateAction<string>>;
  insertIntoComposer: (snippet: string) => void;
  refreshGitStatus: () => Promise<void>;
  startFreshSession: (cwdOverride?: string) => Promise<void>;
  resumeSavedSession: (session: SavedSessionSummary, inNewTab?: boolean) => Promise<void>;
  importExternalSession: (source: "claude" | "codex" | "agy") => Promise<void>;
  reconnectOmp: () => Promise<void>;
  sendPrompt: (
    message: string,
    mode?: "prompt" | "steer" | "follow_up",
    images?: ImageAttachment[]
  ) => Promise<void>;
  removeQueuedPrompt: (id: string) => void;
  abortTurn: () => Promise<void>;
  selectModel: (provider: string, modelId: string) => Promise<void>;
  selectThinkingLevel: (level: string) => Promise<void>;
  setPermissionMode: (mode: PermissionMode) => void;
  cyclePermissionMode: () => void;
  respondToUiRequest: (id: string, response: Record<string, unknown>) => Promise<void>;
  rewindToCheckpoint: (checkpointId: string) => Promise<void>;
  renameActiveSession: (title: string) => Promise<void>;
  exportActiveSessionMarkdown: () => Promise<string | null>;
  saveTextAsArtifact: (fileName: string, content: string) => Promise<void>;
  clearRpcLog: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = localStorage.getItem(STORAGE_THEME);
    return saved === "light" ? "light" : "dark";
  });

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("changes");
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);

  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS);
      if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch {
      // ignore
    }
    return DEFAULT_SETTINGS;
  });

  const [ompDetectInfo, setOmpDetectInfo] = useState<OmpDetectResult | null>(null);

  const [workspaces, setWorkspaces] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_WORKSPACES);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [pinnedSessions, setPinnedSessions] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_PINNED);
      if (raw) return JSON.parse(raw);
    } catch {
      // ignore
    }
    return [];
  });

  const [workflows, setWorkflows] = useState<PromptWorkflow[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_WORKFLOWS);
      if (raw) {
        const custom = JSON.parse(raw) as PromptWorkflow[];
        return [...BUILTIN_WORKFLOWS, ...custom.filter((w) => !w.builtin)];
      }
    } catch {
      // ignore
    }
    return BUILTIN_WORKFLOWS;
  });

  const initialCwd = localStorage.getItem(STORAGE_ACTIVE_WORKSPACE) || "";
  const [tabs, setTabs] = useState<SessionTab[]>(() => [createEmptyTab(initialCwd)]);
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0].id);

  const [savedSessions, setSavedSessions] = useState<SavedSessionSummary[]>([]);
  const [composerDraft, setComposerDraft] = useState("");

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const thinkingStartMap = useRef<Map<string, number>>(new Map());

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId]
  );

  const updateTab = useCallback((tabId: string, updater: (t: SessionTab) => SessionTab) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? updater(t) : t)));
  }, []);

  useEffect(() => {
    const resolveTheme = (): "dark" | "light" => {
      if (settings.themePreference === "system") {
        return window.matchMedia?.("(prefers-color-scheme: light)").matches
          ? "light"
          : "dark";
      }
      return settings.themePreference;
    };

    const applyAppearance = () => {
      const resolved = resolveTheme();
      setTheme(resolved);
      const root = document.documentElement;
      root.classList.remove("dark", "light");
      root.classList.add(resolved);
      root.setAttribute("data-accent", settings.brandAccent || "ember");
      root.style.setProperty("--chat-font-size", `${settings.chatFontSize || 14.5}px`);
      root.style.setProperty("--code-font-size", `${settings.codeFontSize || 12.5}px`);
      localStorage.setItem(STORAGE_THEME, resolved);
    };

    applyAppearance();

    if (settings.themePreference === "system" && window.matchMedia) {
      const mq = window.matchMedia("(prefers-color-scheme: light)");
      mq.addEventListener("change", applyAppearance);
      return () => mq.removeEventListener("change", applyAppearance);
    }
  }, [
    settings.brandAccent,
    settings.chatFontSize,
    settings.codeFontSize,
    settings.themePreference,
  ]);

  const toggleTheme = useCallback(() => {
    const nextPref = theme === "dark" ? "light" : "dark";
    setSettings((prev) => {
      const updated = { ...prev, themePreference: nextPref as AppSettings["themePreference"] };
      localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(updated));
      return updated;
    });
  }, [theme]);

  const openSettings = useCallback((section: SettingsSection = "general") => {
    setSettingsSection(section);
    setSettingsOpen(true);
  }, []);

  const appendLog = useCallback(
    (tabId: string, direction: "in" | "out" | "stderr", summary: string, raw: string) => {
      updateTab(tabId, (t) => ({
        ...t,
        rpcLog: [
          ...t.rpcLog.slice(-149),
          { id: makeId("log"), direction, timestamp: Date.now(), summary, raw },
        ],
      }));
    },
    [updateTab]
  );

  const sendRawRpc = useCallback(
    async (tabId: string, payload: Record<string, unknown>) => {
      appendLog(tabId, "out", String(payload.type ?? "rpc"), JSON.stringify(payload));
      await ompSendRpc(tabId, payload);
    },
    [appendLog]
  );

  const refreshGitForTab = useCallback(
    async (tabId: string, cwdOverride?: string) => {
      const target = cwdOverride ?? tabsRef.current.find((t) => t.id === tabId)?.cwd;
      if (!target) return;
      const status = await getGitStatus(target);
      updateTab(tabId, (t) => ({ ...t, gitStatus: status }));
    },
    [updateTab]
  );

  const refreshSessions = useCallback(async () => {
    const list = await listSavedSessions(undefined, 100);
    setSavedSessions(list);
  }, []);

  const requestSyncState = useCallback(
    async (tabId: string) => {
      try {
        await sendRawRpc(tabId, { id: makeId("state"), type: "get_state" });
        await sendRawRpc(tabId, { id: makeId("stats"), type: "get_session_stats" });
      } catch {
        // ignore if disconnected
      }
    },
    [sendRawRpc]
  );

  const bootTabOmp = useCallback(
    async (
      tabId: string,
      cwd: string,
      opts?: { resumePath?: string; importFrom?: "claude" | "codex" | "agy" }
    ) => {
      updateTab(tabId, (t) => ({
        ...t,
        cwd,
        connectionStatus: "connecting",
        connectionError: null,
        pendingUiRequests: [],
        todoPhases: [],
      }));

      try {
        const s = settingsRef.current;
        const detect = await ompStartSession({
          instanceId: tabId,
          cwd,
          ompPath: s.ompPath || undefined,
          resume: opts?.resumePath,
          smol: s.smolModel || undefined,
          slow: s.slowModel || undefined,
          plan: s.planModel || undefined,
          preset: s.preset || undefined,
          thinking: s.defaultThinking || undefined,
          noLsp: s.noLsp,
          noPty: s.noPty,
          offline: s.offline,
          profile: s.profile || undefined,
          importFrom: opts?.importFrom,
          extraEnv: parseExtraEnv(s.extraEnvText),
        });
        setOmpDetectInfo(detect);
        await refreshGitForTab(tabId, cwd);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        updateTab(tabId, (t) => ({
          ...t,
          connectionStatus: "error",
          connectionError: msg,
        }));
      }
    },
    [refreshGitForTab, updateTab]
  );

  // Subscribe to ALL concurrent omp instances via instanceId routing
  useEffect(() => {
    let cleanup: (() => void) | undefined;
    let mounted = true;

    subscribeOmpEvents(
      (env) => {
        if (!mounted) return;
        const tabId = env.instanceId;
        const tabSnapshot = tabsRef.current.find((t) => t.id === tabId);
        if (!tabSnapshot) return;

        const ev = env.event;
        const type = String(ev.type ?? "");
        const rawStr = JSON.stringify(ev);
        if (type !== "message_update") {
          appendLog(tabId, "in", type || "event", rawStr.slice(0, 2000));
        }

        if (type === "ready") {
          updateTab(tabId, (t) => ({
            ...t,
            connectionStatus: "ready",
            connectionError: null,
          }));
          void sendRawRpc(tabId, { id: makeId("state"), type: "get_state" });
          void sendRawRpc(tabId, { id: makeId("models"), type: "get_available_models" });
          void sendRawRpc(tabId, { id: makeId("stats"), type: "get_session_stats" });
          void sendRawRpc(tabId, { id: makeId("msgs"), type: "get_messages" });
          return;
        }

        if (type === "available_commands_update" && Array.isArray(ev.commands)) {
          updateTab(tabId, (t) => ({
            ...t,
            availableCommands: ev.commands as SlashCommand[],
          }));
          return;
        }

        if (type === "command_output") {
          const text = String(ev.text ?? ev.output ?? "");
          if (text.trim()) {
            updateTab(tabId, (t) => ({
              ...t,
              entries: [
                ...t.entries,
                {
                  id: makeId("cmd"),
                  kind: "command_output",
                  command: typeof ev.command === "string" ? ev.command : undefined,
                  text,
                  isError: Boolean(ev.isError),
                  timestamp: Date.now(),
                },
              ],
            }));
          }
          return;
        }

        if (type === "response") {
          const command = String(ev.command ?? "");
          const success = Boolean(ev.success);
          const data = ev.data as Record<string, unknown> | undefined;

          if (!success && typeof ev.error === "string") {
            updateTab(tabId, (t) => ({
              ...t,
              entries: [
                ...t.entries,
                {
                  id: makeId("err"),
                  kind: "system_notice",
                  text: `${command}: ${ev.error}`,
                  level: "error",
                  timestamp: Date.now(),
                },
              ],
            }));
            return;
          }

          if (command === "get_state" && data) {
            const stateData = data as unknown as OmpSessionState;
            updateTab(tabId, (t) => ({
              ...t,
              ompState: stateData,
              todoPhases: Array.isArray(stateData.todoPhases)
                ? stateData.todoPhases
                : t.todoPhases,
            }));
          } else if (command === "get_available_models" && data) {
            const list = Array.isArray(data.models) ? (data.models as ModelInfo[]) : [];
            updateTab(tabId, (t) => ({ ...t, availableModels: list }));
          } else if (command === "get_session_stats" && data) {
            updateTab(tabId, (t) => ({
              ...t,
              sessionStats: data as unknown as SessionStats,
            }));
          } else if (command === "get_messages" && data && Array.isArray(data.messages)) {
            if (data.messages.length > 0) {
              const hydrated = hydrateHistoryMessages(data.messages);
              const firstUser = hydrated.find((e) => e.kind === "user");
              updateTab(tabId, (t) => ({
                ...t,
                entries: hydrated,
                title:
                  t.title === "New session" && firstUser && firstUser.kind === "user"
                    ? firstUser.text.slice(0, 64)
                    : t.title,
              }));
            }
          } else if (command === "set_model" && data) {
            updateTab(tabId, (t) => ({
              ...t,
              ompState: { ...t.ompState, model: data as unknown as ModelInfo },
            }));
          } else if (command === "set_thinking_level") {
            void sendRawRpc(tabId, { id: makeId("state"), type: "get_state" });
          } else if (command === "new_session") {
            updateTab(tabId, (t) => ({
              ...t,
              entries: [],
              pendingUiRequests: [],
              todoPhases: [],
              checkpoints: [],
              queuedPrompts: [],
              title: "New session",
            }));
            void requestSyncState(tabId);
          } else if (command === "bash" && data) {
            const out = String(data.output ?? "");
            const code = typeof data.exitCode === "number" ? data.exitCode : 0;
            updateTab(tabId, (t) => ({
              ...t,
              entries: [
                ...t.entries,
                {
                  id: makeId("bashout"),
                  kind: "command_output",
                  command: `bash (exit ${code})`,
                  text: out || "(no output)",
                  isError: code !== 0,
                  timestamp: Date.now(),
                },
              ],
            }));
          }
          return;
        }

        if (type === "agent_start" || type === "turn_start") {
          updateTab(tabId, (t) => ({
            ...t,
            ompState: { ...t.ompState, isStreaming: true },
          }));
          if (type === "agent_start") {
            thinkingStartMap.current.delete(tabId);
          }
          return;
        }

        if (type === "message_start") {
          const msg = ev.message as Record<string, unknown> | undefined;
          if (msg && msg.role === "assistant") {
            updateTab(tabId, (t) => {
              const last = t.entries[t.entries.length - 1];
              if (last && last.kind === "assistant" && last.isStreaming) {
                return { ...t, ompState: { ...t.ompState, isStreaming: true } };
              }
              return {
                ...t,
                ompState: { ...t.ompState, isStreaming: true },
                entries: [
                  ...t.entries,
                  {
                    id: makeId("a"),
                    kind: "assistant",
                    text: extractText(msg.content),
                    thinking: extractThinking(msg.content),
                    toolCalls: [],
                    isStreaming: true,
                    modelName: typeof msg.model === "string" ? msg.model : undefined,
                    timestamp: Date.now(),
                  },
                ],
              };
            });
          }
          return;
        }

        if (type === "message_update") {
          const ame = ev.assistantMessageEvent as Record<string, unknown> | undefined;
          const msg = ev.message as Record<string, unknown> | undefined;

          updateTab(tabId, (t) => {
            const list = [...t.entries];
            let lastIdx = list.length - 1;
            if (lastIdx < 0 || list[lastIdx].kind !== "assistant") {
              list.push({
                id: makeId("a"),
                kind: "assistant",
                text: "",
                thinking: "",
                toolCalls: [],
                isStreaming: true,
                timestamp: Date.now(),
              });
              lastIdx = list.length - 1;
            }
            const cur = { ...(list[lastIdx] as Extract<ChatEntry, { kind: "assistant" }>) };
            cur.isStreaming = true;

            if (ame) {
              const evType = String(ame.type ?? "");
              const delta = typeof ame.delta === "string" ? ame.delta : "";
              if (evType === "text_delta" && delta) {
                cur.text += delta;
                const start = thinkingStartMap.current.get(tabId);
                if (start && !cur.thinkingDurationMs) {
                  cur.thinkingDurationMs = Date.now() - start;
                }
              } else if (evType === "thinking_delta" && delta) {
                if (!thinkingStartMap.current.has(tabId)) {
                  thinkingStartMap.current.set(tabId, Date.now());
                }
                cur.thinking += delta;
              } else if (evType === "thinking_end") {
                const start = thinkingStartMap.current.get(tabId);
                if (start) cur.thinkingDurationMs = Date.now() - start;
              }
            } else if (msg && msg.role === "assistant") {
              const fullText = extractText(msg.content);
              const fullThinking = extractThinking(msg.content);
              if (fullText) cur.text = fullText;
              if (fullThinking) cur.thinking = fullThinking;
            }

            list[lastIdx] = cur;
            return { ...t, entries: list };
          });
          return;
        }

        if (type === "message_end") {
          const msg = ev.message as Record<string, unknown> | undefined;
          if (msg && msg.role === "assistant") {
            updateTab(tabId, (t) => {
              const list = [...t.entries];
              const lastIdx = list.length - 1;
              if (lastIdx >= 0 && list[lastIdx].kind === "assistant") {
                const cur = { ...(list[lastIdx] as Extract<ChatEntry, { kind: "assistant" }>) };
                const finalText = extractText(msg.content);
                const finalThinking = extractThinking(msg.content);
                if (finalText) cur.text = finalText;
                if (finalThinking) cur.thinking = finalThinking;
                if (typeof msg.model === "string") cur.modelName = msg.model;
                list[lastIdx] = cur;
              }
              return { ...t, entries: list };
            });
          }
          return;
        }

        if (type === "tool_execution_start") {
          const toolCallId = String(ev.toolCallId ?? makeId("tc"));
          const toolName = String(ev.toolName ?? "tool");
          const args = (ev.args ?? {}) as Record<string, unknown>;

          updateTab(tabId, (t) => {
            const list = [...t.entries];
            let lastIdx = list.length - 1;
            if (lastIdx < 0 || list[lastIdx].kind !== "assistant") {
              list.push({
                id: makeId("a"),
                kind: "assistant",
                text: "",
                thinking: "",
                toolCalls: [],
                isStreaming: true,
                timestamp: Date.now(),
              });
              lastIdx = list.length - 1;
            }
            const cur = { ...(list[lastIdx] as Extract<ChatEntry, { kind: "assistant" }>) };
            const existing = cur.toolCalls.findIndex((tc) => tc.id === toolCallId);
            const nextTool: ToolCallItem = {
              id: toolCallId,
              toolName,
              args,
              status: "running",
              output: "",
              startedAt: Date.now(),
            };
            cur.toolCalls =
              existing >= 0
                ? cur.toolCalls.map((tc, i) => (i === existing ? nextTool : tc))
                : [...cur.toolCalls, nextTool];
            list[lastIdx] = cur;
            return { ...t, entries: list };
          });
          return;
        }

        if (type === "tool_execution_update") {
          const toolCallId = String(ev.toolCallId ?? "");
          const { output, diff } = extractToolOutputAndDiff(ev.partialResult ?? ev.result);
          updateTab(tabId, (t) => ({
            ...t,
            entries: t.entries.map((entry) => {
              if (entry.kind !== "assistant") return entry;
              if (!entry.toolCalls.some((tc) => tc.id === toolCallId)) return entry;
              return {
                ...entry,
                toolCalls: entry.toolCalls.map((tc) =>
                  tc.id === toolCallId
                    ? { ...tc, output: output || tc.output, diff: diff ?? tc.diff }
                    : tc
                ),
              };
            }),
          }));
          return;
        }

        if (type === "tool_execution_end") {
          const toolCallId = String(ev.toolCallId ?? "");
          const isError = Boolean(ev.isError);
          const { output, diff } = extractToolOutputAndDiff(ev.result);

          updateTab(tabId, (t) => ({
            ...t,
            entries: t.entries.map((entry) => {
              if (entry.kind !== "assistant") return entry;
              if (!entry.toolCalls.some((tc) => tc.id === toolCallId)) return entry;
              return {
                ...entry,
                toolCalls: entry.toolCalls.map((tc) =>
                  tc.id === toolCallId
                    ? {
                        ...tc,
                        status: isError ? "error" : "success",
                        output: output || tc.output,
                        diff: diff ?? tc.diff,
                        finishedAt: Date.now(),
                      }
                    : tc
                ),
              };
            }),
          }));

          const toolName = String(ev.toolName ?? "");
          if (["edit", "write", "ast_edit", "bash"].includes(toolName)) {
            void refreshGitForTab(tabId);
          }
          if (toolName === "todo") {
            void requestSyncState(tabId);
          }
          return;
        }

        if (type === "agent_end" || type === "turn_end") {
          let nextQueued: QueuedPrompt | undefined;
          updateTab(tabId, (t) => {
            if (type === "agent_end" && t.queuedPrompts.length > 0) {
              nextQueued = t.queuedPrompts[0];
            }
            return {
              ...t,
              ompState: { ...t.ompState, isStreaming: false },
              queuedPrompts: nextQueued ? t.queuedPrompts.slice(1) : t.queuedPrompts,
              entries: t.entries.map((entry) =>
                entry.kind === "assistant" && entry.isStreaming
                  ? { ...entry, isStreaming: false }
                  : entry
              ),
            };
          });
          void requestSyncState(tabId);
          void refreshGitForTab(tabId);
          void refreshSessions();

          if (nextQueued) {
            const q = nextQueued;
            setTimeout(() => {
              void sendRawRpc(tabId, { id: makeId("p"), type: "prompt", message: q.text });
            }, 120);
          }
          return;
        }

        if (type === "auto_compaction_start") {
          updateTab(tabId, (t) => ({ ...t, ompState: { ...t.ompState, isCompacting: true } }));
          return;
        }
        if (type === "auto_compaction_end") {
          updateTab(tabId, (t) => ({ ...t, ompState: { ...t.ompState, isCompacting: false } }));
          void requestSyncState(tabId);
          return;
        }

        if (type === "extension_ui_request") {
          const method = String(ev.method ?? "");
          const id = String(ev.id ?? makeId("ui"));

          if (method === "setWidget" || method === "setStatus" || method === "setTitle") {
            if (method === "setTitle" && typeof ev.title === "string") {
              updateTab(tabId, (t) => ({ ...t, title: ev.title as string }));
            }
            return;
          }
          if (method === "notify") {
            const text = String(ev.message ?? ev.text ?? "");
            if (text.trim()) {
              updateTab(tabId, (t) => ({
                ...t,
                entries: [
                  ...t.entries,
                  {
                    id: makeId("n"),
                    kind: "system_notice",
                    text,
                    level:
                      ev.notifyType === "error"
                        ? "error"
                        : ev.notifyType === "warning"
                          ? "warn"
                          : "info",
                    timestamp: Date.now(),
                  },
                ],
              }));
            }
            return;
          }
          if (method === "setEditorText" && typeof ev.text === "string" && tabId === activeTabIdRef.current) {
            setComposerDraft(ev.text);
            return;
          }

          // Honor Claude Code permission modes on confirm dialogs
          if (method === "confirm") {
            const mode = tabSnapshot.permissionMode;
            const desc = `${String(ev.title ?? "")} ${String(ev.message ?? "")}`.toLowerCase();
            const isEditLike =
              desc.includes("edit") ||
              desc.includes("write") ||
              desc.includes("file") ||
              desc.includes("patch") ||
              desc.includes("create");
            if (mode === "yolo" || (mode === "auto_edits" && isEditLike)) {
              void sendRawRpc(tabId, {
                type: "extension_ui_response",
                id,
                confirmed: true,
              });
              return;
            }
          }

          const req: ExtensionUiRequest = {
            id,
            method,
            title: typeof ev.title === "string" ? ev.title : undefined,
            message: typeof ev.message === "string" ? ev.message : undefined,
            placeholder: typeof ev.placeholder === "string" ? ev.placeholder : undefined,
            defaultValue: typeof ev.defaultValue === "string" ? ev.defaultValue : undefined,
            options: Array.isArray(ev.options)
              ? (ev.options as ExtensionUiRequest["options"])
              : undefined,
            html: typeof ev.html === "string" ? ev.html : undefined,
            confirmLabel: typeof ev.confirmLabel === "string" ? ev.confirmLabel : undefined,
            cancelLabel: typeof ev.cancelLabel === "string" ? ev.cancelLabel : undefined,
            raw: ev,
          };
          updateTab(tabId, (t) => ({
            ...t,
            pendingUiRequests: [...t.pendingUiRequests.filter((r) => r.id !== id), req],
          }));
        }
      },
      (stderrEnv) => {
        if (!mounted) return;
        const tabId = stderrEnv.instanceId;
        appendLog(tabId, "stderr", "stderr", stderrEnv.line);
        if (
          stderrEnv.line.includes("No default model selected") ||
          stderrEnv.line.includes("ANTHROPIC_API_KEY") ||
          stderrEnv.line.includes("models.yml")
        ) {
          updateTab(tabId, (t) => ({
            ...t,
            connectionStatus: "error",
            connectionError: t.connectionError
              ? `${t.connectionError}\n${stderrEnv.line}`
              : stderrEnv.line,
          }));
        }
      },
      (exitEnv) => {
        if (!mounted) return;
        const tabId = exitEnv.instanceId;
        appendLog(tabId, "stderr", `exit (${exitEnv.code ?? "?"})`, exitEnv.reason);
        updateTab(tabId, (t) => ({
          ...t,
          ompState: { ...t.ompState, isStreaming: false },
          connectionStatus: t.connectionStatus === "error" ? "error" : "disconnected",
        }));
      }
    ).then((fn) => {
      cleanup = fn;
    });

    return () => {
      mounted = false;
      cleanup?.();
    };
  }, [appendLog, refreshGitForTab, refreshSessions, requestSyncState, sendRawRpc, updateTab]);

  // Bootstrap initial tab + omp detect
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const detected = await ompDetect(settingsRef.current.ompPath || undefined);
      if (cancelled) return;
      setOmpDetectInfo(detected);

      let cwd = tabsRef.current[0]?.cwd;
      if (!cwd) {
        cwd = await getDefaultWorkspaceDir();
        if (cancelled) return;
        localStorage.setItem(STORAGE_ACTIVE_WORKSPACE, cwd);
        setWorkspaces((prev) => {
          const next = prev.includes(cwd) ? prev : [cwd, ...prev];
          localStorage.setItem(STORAGE_WORKSPACES, JSON.stringify(next));
          return next;
        });
        updateTab(tabsRef.current[0].id, (t) => ({ ...t, cwd }));
      } else {
        setWorkspaces((prev) => {
          const next = prev.includes(cwd) ? prev : [cwd, ...prev];
          localStorage.setItem(STORAGE_WORKSPACES, JSON.stringify(next));
          return next;
        });
      }

      await refreshSessions();
      if (!cancelled && detected.found && cwd) {
        await bootTabOmp(tabsRef.current[0].id, cwd);
      } else if (!cancelled && cwd) {
        await refreshGitForTab(tabsRef.current[0].id, cwd);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bootTabOmp, refreshGitForTab, refreshSessions, updateTab]);

  const registerWorkspace = useCallback((path: string) => {
    localStorage.setItem(STORAGE_ACTIVE_WORKSPACE, path);
    setWorkspaces((prev) => {
      const next = prev.includes(path) ? prev : [path, ...prev];
      localStorage.setItem(STORAGE_WORKSPACES, JSON.stringify(next));
      return next;
    });
  }, []);

  const switchTab = useCallback((tabId: string) => {
    setActiveTabId(tabId);
    const found = tabsRef.current.find((t) => t.id === tabId);
    if (found?.cwd) {
      localStorage.setItem(STORAGE_ACTIVE_WORKSPACE, found.cwd);
    }
  }, []);

  const openNewTab = useCallback(
    async (
      cwdOverride?: string,
      opts?: {
        title?: string;
        resumePath?: string;
        isWorktree?: boolean;
        importFrom?: "claude" | "codex" | "agy";
      }
    ) => {
      const targetCwd =
        cwdOverride ||
        tabsRef.current.find((t) => t.id === activeTabIdRef.current)?.cwd ||
        ".";
      registerWorkspace(targetCwd);
      const newTab = createEmptyTab(
        targetCwd,
        opts?.title || "New session",
        Boolean(opts?.isWorktree)
      );
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
      await bootTabOmp(newTab.id, targetCwd, {
        resumePath: opts?.resumePath,
        importFrom: opts?.importFrom,
      });
    },
    [bootTabOmp, registerWorkspace]
  );

  const closeTab = useCallback(async (tabId: string) => {
    await ompStopSession(tabId);
    setTabs((prev) => {
      if (prev.length <= 1) {
        const fresh = createEmptyTab(prev[0].cwd);
        setActiveTabId(fresh.id);
        void bootTabOmp(fresh.id, fresh.cwd);
        return [fresh];
      }
      const idx = prev.findIndex((t) => t.id === tabId);
      const next = prev.filter((t) => t.id !== tabId);
      if (activeTabIdRef.current === tabId) {
        const fallback = next[Math.max(0, idx - 1)] ?? next[0];
        setActiveTabId(fallback.id);
      }
      return next;
    });
  }, [bootTabOmp]);

  const createWorktreeAndOpenTab = useCallback(
    async (branchName: string) => {
      const baseCwd =
        tabsRef.current.find((t) => t.id === activeTabIdRef.current)?.cwd || ".";
      const wtPath = await gitCreateWorktree(baseCwd, branchName);
      await openNewTab(wtPath, { title: `wt: ${branchName}`, isWorktree: true });
      return wtPath;
    },
    [openNewTab]
  );

  const setPermissionMode = useCallback(
    (mode: PermissionMode) => {
      const tabId = activeTabIdRef.current;
      updateTab(tabId, (t) => ({ ...t, permissionMode: mode }));
    },
    [updateTab]
  );

  const cyclePermissionMode = useCallback(() => {
    const order: PermissionMode[] = ["ask", "plan", "auto_edits", "yolo"];
    const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current)?.permissionMode ?? "ask";
    const next = order[(order.indexOf(cur) + 1) % order.length];
    setPermissionMode(next);
  }, [setPermissionMode]);

  // Global keyboard shortcuts (Claude Code + Antigravity + Vercel)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === "m") {
        e.preventDefault();
        setSettingsSection("accounts");
        setSettingsOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === "t") {
        e.preventDefault();
        void openNewTab();
      } else if (mod && e.key.toLowerCase() === "w") {
        e.preventDefault();
        void closeTab(activeTabIdRef.current);
      } else if (mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === "i") {
        e.preventDefault();
        setInspectorOpen((v) => !v);
      } else if (mod && e.key === ",") {
        e.preventDefault();
        setSettingsOpen((v) => !v);
      } else if (e.shiftKey && e.key === "Tab") {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === "TEXTAREA" || tag === "BODY") {
          e.preventDefault();
          cyclePermissionMode();
        }
      } else if (e.key === "Escape") {
        if (commandPaletteOpen) {
          setCommandPaletteOpen(false);
        } else if (settingsOpen) {
          setSettingsOpen(false);
        } else {
          const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
          if (cur?.ompState.isStreaming) {
            e.preventDefault();
            void sendRawRpc(cur.id, { id: makeId("abort"), type: "abort" });
          }
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [closeTab, commandPaletteOpen, cyclePermissionMode, openNewTab, sendRawRpc, settingsOpen]);

  const updateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(next));
  }, []);

  const selectWorkspace = useCallback(
    async (path: string) => {
      registerWorkspace(path);
      const tabId = activeTabIdRef.current;
      updateTab(tabId, (t) => ({
        ...t,
        cwd: path,
        entries: [],
        checkpoints: [],
        queuedPrompts: [],
        title: "New session",
      }));
      await bootTabOmp(tabId, path);
    },
    [bootTabOmp, registerWorkspace, updateTab]
  );

  const addWorkspaceViaDialog = useCallback(async () => {
    const picked = await pickWorkspaceFolder();
    if (picked) {
      await selectWorkspace(picked);
    }
  }, [selectWorkspace]);

  const removeWorkspace = useCallback((path: string) => {
    setWorkspaces((prev) => {
      const next = prev.filter((w) => w !== path);
      localStorage.setItem(STORAGE_WORKSPACES, JSON.stringify(next));
      return next;
    });
  }, []);

  const togglePinSession = useCallback((path: string) => {
    setPinnedSessions((prev) => {
      const next = prev.includes(path) ? prev.filter((p) => p !== path) : [path, ...prev];
      localStorage.setItem(STORAGE_PINNED, JSON.stringify(next));
      return next;
    });
  }, []);

  const deleteSession = useCallback(
    async (path: string) => {
      await deleteSavedSession(path);
      setPinnedSessions((prev) => {
        const next = prev.filter((p) => p !== path);
        localStorage.setItem(STORAGE_PINNED, JSON.stringify(next));
        return next;
      });
      await refreshSessions();
    },
    [refreshSessions]
  );

  const startFreshSession = useCallback(
    async (cwdOverride?: string) => {
      const tabId = activeTabIdRef.current;
      const cur = tabsRef.current.find((t) => t.id === tabId);
      const targetCwd = cwdOverride ?? cur?.cwd ?? ".";
      updateTab(tabId, (t) => ({
        ...t,
        entries: [],
        pendingUiRequests: [],
        todoPhases: [],
        checkpoints: [],
        queuedPrompts: [],
        title: "New session",
      }));

      if (cur?.connectionStatus === "ready" && (!cwdOverride || cwdOverride === cur.cwd)) {
        try {
          await sendRawRpc(tabId, { id: makeId("new"), type: "new_session" });
          return;
        } catch {
          // fallback
        }
      }
      await bootTabOmp(tabId, targetCwd);
    },
    [bootTabOmp, sendRawRpc, updateTab]
  );

  const resumeSavedSession = useCallback(
    async (session: SavedSessionSummary, inNewTab = false) => {
      const targetCwd = session.cwd || activeTab.cwd || ".";
      registerWorkspace(targetCwd);
      if (inNewTab) {
        await openNewTab(targetCwd, { title: session.title, resumePath: session.path });
        return;
      }
      const tabId = activeTabIdRef.current;
      updateTab(tabId, (t) => ({
        ...t,
        cwd: targetCwd,
        entries: [],
        checkpoints: [],
        title: session.title,
      }));
      await bootTabOmp(tabId, targetCwd, { resumePath: session.path });
    },
    [activeTab.cwd, bootTabOmp, openNewTab, registerWorkspace, updateTab]
  );

  const importExternalSession = useCallback(
    async (source: "claude" | "codex" | "agy") => {
      const label =
        source === "claude" ? "Claude import" : source === "codex" ? "Codex import" : "AGY import";
      await openNewTab(activeTab.cwd, { title: label, importFrom: source });
    },
    [activeTab.cwd, openNewTab]
  );

  const reconnectOmp = useCallback(async () => {
    const tabId = activeTabIdRef.current;
    const cur = tabsRef.current.find((t) => t.id === tabId);
    const detected = await ompDetect(settingsRef.current.ompPath || undefined);
    setOmpDetectInfo(detected);
    if (cur?.cwd) {
      await ompStopSession(tabId);
      await bootTabOmp(tabId, cur.cwd);
    }
  }, [bootTabOmp]);

  const sendPrompt = useCallback(
    async (
      message: string,
      mode: "prompt" | "steer" | "follow_up" = "prompt",
      images?: ImageAttachment[]
    ) => {
      const trimmed = message.trim();
      if (!trimmed && (!images || images.length === 0)) return;
      const tabId = activeTabIdRef.current;
      const cur = tabsRef.current.find((t) => t.id === tabId);
      if (!cur) return;

      // !bash shortcut
      if (trimmed.startsWith("!") && trimmed.length > 1) {
        const cmd = trimmed.slice(1).trim();
        updateTab(tabId, (t) => ({
          ...t,
          entries: [
            ...t.entries,
            { id: makeId("u"), kind: "user", text: trimmed, timestamp: Date.now() },
          ],
        }));
        await sendRawRpc(tabId, { id: makeId("bash"), type: "bash", command: cmd });
        return;
      }

      // Queue follow-ups cleanly if user explicitly queued while streaming
      if (mode === "follow_up" && cur.ompState.isStreaming) {
        updateTab(tabId, (t) => ({
          ...t,
          queuedPrompts: [
            ...t.queuedPrompts,
            { id: makeId("q"), text: trimmed, createdAt: Date.now() },
          ],
        }));
        return;
      }

      // Plan-mode prefix injection for regular prompts when in Plan mode
      let wireMessage = trimmed;
      if (cur.permissionMode === "plan" && !trimmed.startsWith("/") && mode === "prompt") {
        wireMessage = `[PLAN MODE — Read-only analysis only. Do NOT modify files or run mutating commands yet. Present a clear implementation plan and ask for approval.]\n\n${trimmed}`;
      }

      if (!trimmed.startsWith("/")) {
        const cpId = makeId("cp");
        updateTab(tabId, (t) => {
          const turnIndex = t.checkpoints.length + 1;
          const cp: SessionCheckpoint = {
            id: cpId,
            turnIndex,
            label: trimmed.slice(0, 72),
            entryCount: t.entries.length,
            timestamp: Date.now(),
          };
          return {
            ...t,
            title: t.title === "New session" ? trimmed.slice(0, 64) : t.title,
            checkpoints: [...t.checkpoints, cp],
            entries: [
              ...t.entries,
              {
                id: makeId("u"),
                kind: "user",
                text: trimmed,
                images: images?.map((img) => ({ name: img.name, dataUrl: img.dataUrl })),
                checkpointId: cpId,
                timestamp: Date.now(),
              },
            ],
          };
        });
      }

      const imagePayload =
        images && images.length > 0
          ? images.map((img) => ({
              type: "image",
              mimeType: img.mimeType,
              data: img.base64,
            }))
          : undefined;

      if (mode === "steer") {
        await sendRawRpc(tabId, { id: makeId("steer"), type: "steer", message: wireMessage });
      } else {
        await sendRawRpc(tabId, {
          id: makeId("p"),
          type: "prompt",
          message: wireMessage,
          ...(imagePayload ? { images: imagePayload } : {}),
        });
      }
    },
    [sendRawRpc, updateTab]
  );

  const removeQueuedPrompt = useCallback(
    (id: string) => {
      const tabId = activeTabIdRef.current;
      updateTab(tabId, (t) => ({
        ...t,
        queuedPrompts: t.queuedPrompts.filter((q) => q.id !== id),
      }));
    },
    [updateTab]
  );

  const abortTurn = useCallback(async () => {
    const tabId = activeTabIdRef.current;
    await sendRawRpc(tabId, { id: makeId("abort"), type: "abort" });
    updateTab(tabId, (t) => ({ ...t, ompState: { ...t.ompState, isStreaming: false } }));
  }, [sendRawRpc, updateTab]);

  const selectModel = useCallback(
    async (provider: string, modelId: string) => {
      await sendRawRpc(activeTabIdRef.current, {
        id: makeId("model"),
        type: "set_model",
        provider,
        modelId,
      });
    },
    [sendRawRpc]
  );

  const selectThinkingLevel = useCallback(
    async (level: string) => {
      const tabId = activeTabIdRef.current;
      await sendRawRpc(tabId, {
        id: makeId("think"),
        type: "set_thinking_level",
        level,
      });
      updateTab(tabId, (t) => ({
        ...t,
        ompState: { ...t.ompState, thinkingLevel: level },
      }));
    },
    [sendRawRpc, updateTab]
  );

  const respondToUiRequest = useCallback(
    async (id: string, response: Record<string, unknown>) => {
      const tabId = activeTabIdRef.current;
      await sendRawRpc(tabId, {
        type: "extension_ui_response",
        id,
        ...response,
      });
      updateTab(tabId, (t) => ({
        ...t,
        pendingUiRequests: t.pendingUiRequests.filter((r) => r.id !== id),
      }));
    },
    [sendRawRpc, updateTab]
  );

  const rewindToCheckpoint = useCallback(
    async (checkpointId: string) => {
      const tabId = activeTabIdRef.current;
      const cur = tabsRef.current.find((t) => t.id === tabId);
      if (!cur) return;
      const cp = cur.checkpoints.find((c) => c.id === checkpointId);
      if (!cp) return;

      // Put the checkpoint prompt back in composer for easy editing (Claude Code Esc-Esc style!)
      const userEntry = cur.entries.find(
        (e) => e.kind === "user" && e.checkpointId === checkpointId
      );
      if (userEntry && userEntry.kind === "user") {
        setComposerDraft(userEntry.text);
      }

      updateTab(tabId, (t) => ({
        ...t,
        entries: t.entries.slice(0, cp.entryCount),
        checkpoints: t.checkpoints.filter((c) => c.turnIndex < cp.turnIndex),
      }));

      // Trigger omp's rewind / tree reset notice
      await sendRawRpc(tabId, {
        id: makeId("notice"),
        type: "prompt",
        message: "/context",
      }).catch(() => {});
    },
    [sendRawRpc, updateTab]
  );

  const renameActiveSession = useCallback(
    async (title: string) => {
      const clean = title.trim();
      if (!clean) return;
      const tabId = activeTabIdRef.current;
      updateTab(tabId, (t) => ({ ...t, title: clean }));
      try {
        await sendRawRpc(tabId, {
          id: makeId("ren"),
          type: "prompt",
          message: `/rename ${clean}`,
        });
      } catch {
        // local rename already applied
      }
    },
    [sendRawRpc, updateTab]
  );

  const exportActiveSessionMarkdown = useCallback(async () => {
    const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
    if (!cur) return null;
    const lines: string[] = [
      `# ${cur.title}`,
      ``,
      `- **Workspace:** \`${cur.cwd}\``,
      `- **Model:** \`${cur.ompState.model?.name || cur.ompState.model?.id || "unknown"}\``,
      `- **Exported:** ${new Date().toISOString()}`,
      ``,
      `---`,
      ``,
    ];
    for (const e of cur.entries) {
      if (e.kind === "user") {
        lines.push(`## User\n\n${e.text}\n`);
      } else if (e.kind === "assistant") {
        lines.push(`## Sangi-omj\n`);
        if (e.thinking) {
          lines.push(`<details><summary>Thinking</summary>\n\n${e.thinking}\n\n</details>\n`);
        }
        for (const tc of e.toolCalls) {
          lines.push(`- Tool \`${tc.toolName}\` (${tc.status})`);
        }
        if (e.text) lines.push(`\n${e.text}\n`);
      } else if (e.kind === "command_output") {
        lines.push(`\`\`\`text\n${e.text}\n\`\`\`\n`);
      }
    }
    const slug = cur.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 48);
    return exportSessionToDisk(`${slug || "sangi-session"}.md`, lines.join("\n"));
  }, []);

  const saveTextAsArtifact = useCallback(
    async (fileName: string, content: string) => {
      const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      if (!cur?.cwd) return;
      const rel = fileName.includes("/") ? fileName : `.omp/artifacts/${fileName}`;
      await writeWorkspaceFile(cur.cwd, rel, content);
      setInspectorTab("plan");
      setInspectorOpen(true);
    },
    []
  );

  const addWorkflow = useCallback((wf: Omit<PromptWorkflow, "id">) => {
    const created: PromptWorkflow = { ...wf, id: makeId("wf"), builtin: false };
    setWorkflows((prev) => {
      const next = [...prev, created];
      localStorage.setItem(
        STORAGE_WORKFLOWS,
        JSON.stringify(next.filter((w) => !w.builtin))
      );
      return next;
    });
  }, []);

  const deleteWorkflow = useCallback((id: string) => {
    setWorkflows((prev) => {
      const next = prev.filter((w) => w.id !== id || w.builtin);
      localStorage.setItem(
        STORAGE_WORKFLOWS,
        JSON.stringify(next.filter((w) => !w.builtin))
      );
      return next;
    });
  }, []);

  const insertIntoComposer = useCallback((snippet: string) => {
    setComposerDraft((prev) => {
      if (!prev) return snippet;
      return prev.endsWith(" ") ? `${prev}${snippet}` : `${prev} ${snippet}`;
    });
  }, []);

  const clearRpcLog = useCallback(() => {
    updateTab(activeTabIdRef.current, (t) => ({ ...t, rpcLog: [] }));
  }, [updateTab]);

  const refreshGitStatus = useCallback(async () => {
    await refreshGitForTab(activeTabIdRef.current);
  }, [refreshGitForTab]);

  return (
    <AppContext.Provider
      value={{
        theme,
        toggleTheme,
        sidebarOpen,
        setSidebarOpen,
        inspectorOpen,
        setInspectorOpen,
        inspectorTab,
        setInspectorTab,
        terminalOpen,
        setTerminalOpen,
        settingsOpen,
        setSettingsOpen,
        settingsSection,
        setSettingsSection,
        openSettings,
        commandPaletteOpen,
        setCommandPaletteOpen,
        settings,
        updateSettings,
        ompDetectInfo,
        tabs,
        activeTabId,
        activeTab,
        switchTab,
        openNewTab,
        closeTab,
        createWorktreeAndOpenTab,
        workspaces,
        activeWorkspace: activeTab.cwd,
        selectWorkspace,
        addWorkspaceViaDialog,
        removeWorkspace,
        savedSessions,
        pinnedSessions,
        togglePinSession,
        deleteSession,
        refreshSessions,
        activeSessionTitle: activeTab.title,
        connectionStatus: activeTab.connectionStatus,
        connectionError: activeTab.connectionError,
        ompState: activeTab.ompState,
        sessionStats: activeTab.sessionStats,
        availableModels: activeTab.availableModels,
        availableCommands: activeTab.availableCommands,
        todoPhases: activeTab.todoPhases,
        gitStatus: activeTab.gitStatus,
        entries: activeTab.entries,
        pendingUiRequests: activeTab.pendingUiRequests,
        checkpoints: activeTab.checkpoints,
        queuedPrompts: activeTab.queuedPrompts,
        permissionMode: activeTab.permissionMode,
        rpcLog: activeTab.rpcLog,
        workflows,
        addWorkflow,
        deleteWorkflow,
        composerDraft,
        setComposerDraft,
        insertIntoComposer,
        refreshGitStatus,
        startFreshSession,
        resumeSavedSession,
        importExternalSession,
        reconnectOmp,
        sendPrompt,
        removeQueuedPrompt,
        abortTurn,
        selectModel,
        selectThinkingLevel,
        setPermissionMode,
        cyclePermissionMode,
        respondToUiRequest,
        rewindToCheckpoint,
        renameActiveSession,
        exportActiveSessionMarkdown,
        saveTextAsArtifact,
        clearRpcLog,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}
