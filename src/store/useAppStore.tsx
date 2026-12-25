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
import { DEFAULT_SETTINGS, mergeAppSettings } from "../lib/brandThemes";
import { modelSelector } from "../lib/modelPicker";
import {
  autoApprovalValue,
  describeStop,
  extractText,
  extractThinking,
  extractThinkingDuration,
  extractToolOutputAndDiff,
  findBranchEntry,
  hydrateHistoryMessages,
  parseQueuedMessages,
} from "../lib/ompProtocol";
import type {
  AppSettings,
  ChatEntry,
  ExtensionUiRequest,
  GitStatusResult,
  ImageAttachment,
  ModelInfo,
  ModelPickerRow,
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

const STORAGE_WORKSPACES = "sangi_omp_workspaces_v1";
const STORAGE_ACTIVE_WORKSPACE = "sangi_omp_active_workspace_v1";
const STORAGE_THEME = "sangi_omp_theme_v1";
const STORAGE_SETTINGS = "sangi_omp_settings_v2";
const STORAGE_PINNED = "sangi_omp_pinned_sessions_v1";
const STORAGE_WORKFLOWS = "sangi_omp_workflows_v1";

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

type AssistantEntry = Extract<ChatEntry, { kind: "assistant" }>;
type UserEntry = Extract<ChatEntry, { kind: "user" }>;

const isSentToModel = (e: ChatEntry): e is UserEntry => e.kind === "user" && !e.local;

/** Returns a copy of the entries with the running assistant message replaced, adding one if needed. */
function patchStreamingEntry(
  entries: ChatEntry[],
  patch: (cur: AssistantEntry) => AssistantEntry
): ChatEntry[] {
  const list = [...entries];
  let idx = list.length - 1;
  while (idx >= 0) {
    const e = list[idx];
    if (e.kind === "assistant" && e.isStreaming) break;
    idx--;
  }
  if (idx < 0) {
    list.push({
      id: makeId("a"),
      kind: "assistant",
      text: "",
      thinking: "",
      toolCalls: [],
      isStreaming: true,
      timestamp: Date.now(),
    });
    idx = list.length - 1;
  }
  list[idx] = patch(list[idx] as AssistantEntry);
  return list;
}

/** Ends running messages and drops the ones that never produced anything. */
function finishStreamingEntries(entries: ChatEntry[]): ChatEntry[] {
  return entries.flatMap((entry): ChatEntry[] => {
    if (entry.kind !== "assistant" || !entry.isStreaming) return [entry];
    if (!entry.text && !entry.thinking && entry.toolCalls.length === 0) return [];
    return [{ ...entry, isStreaming: false }];
  });
}

function notice(text: string, level: "info" | "warn" | "error"): ChatEntry {
  return { id: makeId("n"), kind: "system_notice", text, level, timestamp: Date.now() };
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function createEmptyTab(
  cwd: string,
  title = "New session",
  isWorktree = false,
  permissionMode: PermissionMode = "ask"
): SessionTab {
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
    modelRows: [],
    recentModelCount: 0,
    switchingModel: null,
    availableCommands: [],
    todoPhases: [],
    gitStatus: EMPTY_GIT,
    entries: [],
    pendingUiRequests: [],
    queuedPrompts: [],
    permissionMode,
    rpcLog: [],
  };
}

export type InspectorTab = "changes" | "plan" | "files" | "session";
export type SettingsSection =
  | "general"
  | "appearance"
  | "terminal"
  | "accounts"
  | "tools"
  | "harness"
  | "updates";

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
  modelRows: ModelPickerRow[];
  recentModelCount: number;
  switchingModel: string | null;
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
  /** Restarts omp on the same conversation, optionally on another "provider/model". */
  reconnectOmp: (opts?: { model?: string }) => Promise<void>;
  /** Moves idle sessions to a newly installed omp. Resolves to how many are still running. */
  restartIdleSessions: () => Promise<number>;
  /** Resolves to false when the message could not be handed to omp. */
  sendPrompt: (
    message: string,
    mode?: "prompt" | "steer" | "follow_up",
    images?: ImageAttachment[]
  ) => Promise<boolean>;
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
      if (raw) return mergeAppSettings(JSON.parse(raw));
    } catch {
      // ignore
    }
    return { ...DEFAULT_SETTINGS };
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
  const [tabs, setTabs] = useState<SessionTab[]>(() => [
    createEmptyTab(initialCwd, "New session", false, settings.defaultPermissionMode),
  ]);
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
  const pendingRpc = useRef<
    Map<string, { tabId: string; resolve: (data: unknown) => void; reject: (e: Error) => void }>
  >(new Map());
  const sendChains = useRef<Map<string, Promise<void>>>(new Map());
  const syncTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  /** Tabs with a `/plan` command in flight: their reported plan state is not settled yet. */
  const planSwitches = useRef<Map<string, number>>(new Map());
  /** The mode each tab returns to when omp leaves plan mode. */
  const modeBeforePlan = useRef<Map<string, PermissionMode>>(new Map());

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId]
  );

  const checkpoints = useMemo<SessionCheckpoint[]>(
    () =>
      activeTab.entries
        .filter(isSentToModel)
        .filter((e) => e.checkpointId)
        .map((e, i) => ({
          id: e.checkpointId!,
          turnIndex: i + 1,
          label: e.text.slice(0, 72) || "(image)",
          timestamp: e.timestamp,
        })),
    [activeTab.entries]
  );

  const updateTab = useCallback((tabId: string, updater: (t: SessionTab) => SessionTab) => {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? updater(t) : t)));
  }, []);

  const addNotice = useCallback(
    (tabId: string, text: string, level: "info" | "warn" | "error") => {
      updateTab(tabId, (t) => ({ ...t, entries: [...t.entries, notice(text, level)] }));
    },
    [updateTab]
  );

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
      appendLog(tabId, "out", String(payload.type ?? "rpc"), JSON.stringify(payload).slice(0, 2000));
      // omp runs input in arrival order ("/plan off", then a prompt), and separate IPC calls
      // can overtake each other, so each tab sends one at a time.
      const previous = sendChains.current.get(tabId) ?? Promise.resolve();
      const sent = previous.catch(() => {}).then(() => ompSendRpc(tabId, payload));
      sendChains.current.set(tabId, sent);
      await sent;
    },
    [appendLog]
  );

  /** Sends a command and waits for omp's response to it. Rejects with omp's error text. */
  const requestRpc = useCallback(
    <T,>(tabId: string, payload: Record<string, unknown>, timeoutMs = 30_000): Promise<T> => {
      const id = makeId("rq");
      return new Promise<T>((resolve, reject) => {
        const timer =
          timeoutMs > 0
            ? setTimeout(() => {
                pendingRpc.current.delete(id);
                reject(new Error(`omp did not answer ${String(payload.type)} in time`));
              }, timeoutMs)
            : undefined;
        pendingRpc.current.set(id, {
          tabId,
          resolve: (data) => {
            clearTimeout(timer);
            resolve(data as T);
          },
          reject: (e) => {
            clearTimeout(timer);
            reject(e);
          },
        });
        sendRawRpc(tabId, { ...payload, id }).catch((err) => {
          const waiting = pendingRpc.current.get(id);
          pendingRpc.current.delete(id);
          waiting?.reject(new Error(errorText(err)));
        });
      });
    },
    [sendRawRpc]
  );

  const rejectPendingRpc = useCallback((tabId: string, reason: string) => {
    for (const [id, waiting] of pendingRpc.current) {
      if (waiting.tabId !== tabId) continue;
      pendingRpc.current.delete(id);
      waiting.reject(new Error(reason));
    }
  }, []);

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
      const [state, stats] = await Promise.allSettled([
        requestRpc<OmpSessionState>(tabId, { type: "get_state" }),
        requestRpc<SessionStats>(tabId, { type: "get_session_stats" }),
      ]);
      updateTab(tabId, (t) => {
        const next = { ...t };
        if (stats.status === "fulfilled" && stats.value) next.sessionStats = stats.value;
        if (state.status !== "fulfilled" || !state.value) return next;
        const s = state.value;
        next.ompState = s;
        next.title = s.sessionName?.trim() || t.title;
        next.queuedPrompts = parseQueuedMessages(
          (s as unknown as Record<string, unknown>).queuedMessages
        );
        if (Array.isArray(s.todoPhases)) next.todoPhases = s.todoPhases;
        // omp leaves plan mode by itself once a plan is approved, and `/plan` can be typed.
        if (typeof s.planModeEnabled === "boolean" && !planSwitches.current.get(tabId)) {
          if (s.planModeEnabled) next.permissionMode = "plan";
          else if (t.permissionMode === "plan") {
            next.permissionMode = modeBeforePlan.current.get(tabId) ?? "ask";
          }
        }
        return next;
      });
    },
    [requestRpc, updateTab]
  );

  /** Coalesces the bursts of change events omp sends around a switch into one refresh. */
  const scheduleSync = useCallback(
    (tabId: string) => {
      clearTimeout(syncTimers.current.get(tabId));
      syncTimers.current.set(
        tabId,
        setTimeout(() => {
          syncTimers.current.delete(tabId);
          void requestSyncState(tabId);
        }, 60)
      );
    },
    [requestSyncState]
  );

  const refreshModels = useCallback(
    async (tabId: string, includeCatalog = false) => {
      const [picker, catalog] = await Promise.allSettled([
        // Missing before omp 19.8: the picker then falls back to the plain catalog
        requestRpc<{ rows?: ModelPickerRow[]; recent?: number }>(tabId, {
          type: "get_model_picker",
          limit: 2000,
        }),
        includeCatalog
          ? requestRpc<{ models?: ModelInfo[] }>(tabId, { type: "get_available_models" })
          : Promise.resolve(null),
      ]);
      updateTab(tabId, (t) => ({
        ...t,
        ...(picker.status === "fulfilled" && Array.isArray(picker.value?.rows)
          ? { modelRows: picker.value.rows, recentModelCount: picker.value.recent ?? 0 }
          : {}),
        ...(catalog.status === "fulfilled" && Array.isArray(catalog.value?.models)
          ? { availableModels: catalog.value.models }
          : {}),
      }));
    },
    [requestRpc, updateTab]
  );

  const loadHistory = useCallback(
    async (tabId: string) => {
      const data = await requestRpc<{ messages?: unknown[] }>(tabId, { type: "get_messages" });
      return hydrateHistoryMessages(data?.messages ?? []);
    },
    [requestRpc]
  );

  const setOmpPlanMode = useCallback(
    async (tabId: string, enabled: boolean) => {
      planSwitches.current.set(tabId, (planSwitches.current.get(tabId) ?? 0) + 1);
      try {
        await requestRpc(tabId, { type: "prompt", message: `/plan ${enabled ? "on" : "off"}` });
      } catch (err) {
        addNotice(tabId, `Could not turn plan mode ${enabled ? "on" : "off"}: ${errorText(err)}`, "error");
      } finally {
        planSwitches.current.set(tabId, (planSwitches.current.get(tabId) ?? 1) - 1);
        scheduleSync(tabId);
      }
    },
    [addNotice, requestRpc, scheduleSync]
  );

  const eventsReadyRef = useRef<Promise<void>>(Promise.resolve());

  const bootTabOmp = useCallback(
    async (
      tabId: string,
      cwd: string,
      opts?: {
        resumePath?: string;
        importFrom?: "claude" | "codex" | "agy";
        model?: string;
        thinking?: string;
      }
    ) => {
      rejectPendingRpc(tabId, "omp was restarted");
      updateTab(tabId, (t) => ({
        ...t,
        cwd,
        connectionStatus: "connecting",
        connectionError: null,
        pendingUiRequests: [],
        todoPhases: [],
        queuedPrompts: [],
        switchingModel: null,
        ompState: { ...t.ompState, isStreaming: false, isCompacting: false },
        entries: finishStreamingEntries(t.entries),
      }));

      try {
        // Ensure Tauri `omp-event` listeners are attached before spawning `omp`
        await eventsReadyRef.current;
        const s = settingsRef.current;
        // A saved conversation carries its own model and effort: the defaults are for new ones
        const fresh = !opts?.resumePath && !opts?.importFrom;
        const detect = await ompStartSession({
          instanceId: tabId,
          cwd,
          ompPath: s.ompPath || undefined,
          resume: opts?.resumePath,
          model: opts?.model ?? ((fresh && s.defaultModel) || undefined),
          smol: s.smolModel || undefined,
          slow: s.slowModel || undefined,
          plan: s.planModel || undefined,
          preset: s.preset || undefined,
          thinking: opts?.thinking ?? ((fresh && s.defaultThinking) || undefined),
          noLsp: s.noLsp,
          noPty: s.noPty,
          offline: s.offline,
          profile: s.profile || undefined,
          // omp's own default runs every tool unasked. It asks for each one here, and the
          // tab's permission mode decides which requests reach the user.
          approvalMode: "always-ask",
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
    [refreshGitForTab, rejectPendingRpc, updateTab]
  );

  // Subscribe to ALL concurrent omp instances via instanceId routing
  useEffect(() => {
    let cleanup: (() => void) | undefined;
    let mounted = true;
    let resolveReady: (() => void) | undefined;
    eventsReadyRef.current = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });

    subscribeOmpEvents(
      (env) => {
        if (!mounted) return;
        const tabId = env.instanceId;
        const tabSnapshot = tabsRef.current.find((t) => t.id === tabId);
        if (!tabSnapshot) return;

        const ev = env.event;
        const type = String(ev.type ?? "");
        if (type !== "message_update") {
          appendLog(tabId, "in", type || "event", JSON.stringify(ev).slice(0, 2000));
        }

        if (type === "ready") {
          updateTab(tabId, (t) => ({
            ...t,
            connectionStatus: "ready",
            connectionError: null,
          }));
          // Deltas are all the chat reads; full snapshots resend the whole message each token
          requestRpc(tabId, {
            type: "set_event_filter",
            events: null,
            messageUpdates: "delta",
          }).catch(() => {});
          if (tabSnapshot.permissionMode === "plan") void setOmpPlanMode(tabId, true);
          else void requestSyncState(tabId);
          void refreshModels(tabId, true);
          loadHistory(tabId)
            .then((hydrated) => {
              if (hydrated.length === 0) return;
              const firstUser = hydrated.find(isSentToModel);
              updateTab(tabId, (t) => ({
                ...t,
                // A prompt sent while the history was loading stays below it
                entries: [
                  ...hydrated,
                  ...t.entries.filter((e) => e.kind === "user" && e.awaitingEcho),
                ],
                title:
                  t.title === "New session" && firstUser ? firstUser.text.slice(0, 64) : t.title,
              }));
            })
            .catch((err) => addNotice(tabId, `Could not load history: ${errorText(err)}`, "error"));
          return;
        }

        if (type === "queue_update") {
          updateTab(tabId, (t) => ({ ...t, queuedPrompts: parseQueuedMessages(ev) }));
          return;
        }

        if (type === "model_changed" || type === "config_update") {
          scheduleSync(tabId);
          void refreshModels(tabId);
          return;
        }

        if (type === "thinking_level_changed") {
          const level = typeof ev.thinkingLevel === "string" ? ev.thinkingLevel : undefined;
          updateTab(tabId, (t) => ({
            ...t,
            ompState: {
              ...t.ompState,
              thinkingLevel: level,
              configuredThinkingLevel:
                typeof ev.configured === "string" ? ev.configured : level,
            },
          }));
          return;
        }

        if (type === "session_info_update") {
          if (typeof ev.title === "string" && ev.title.trim()) {
            const title = ev.title.trim();
            updateTab(tabId, (t) => ({ ...t, title }));
          }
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
          // The mode button already shows what this confirms
          if (planSwitches.current.get(tabId) && /^Plan mode (on|off)\.$/.test(text.trim())) return;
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

          const waiting = pendingRpc.current.get(String(ev.id ?? ""));
          if (waiting) {
            pendingRpc.current.delete(String(ev.id));
            if (success) waiting.resolve(ev.data);
            else waiting.reject(new Error(String(ev.error ?? `${command} failed`)));
            return;
          }

          if (!success && typeof ev.error === "string") {
            addNotice(tabId, `${command}: ${ev.error}`, "error");
            return;
          }

          if (command === "new_session") {
            updateTab(tabId, (t) => ({
              ...t,
              entries: [],
              pendingUiRequests: [],
              todoPhases: [],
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
          return;
        }

        if (type === "message_start") {
          const msg = ev.message as Record<string, unknown> | undefined;
          if (msg?.role === "user") {
            if (msg.attribution !== undefined && msg.attribution !== "user") return;
            updateTab(tabId, (t) => {
              const shown = t.entries.findIndex((e) => e.kind === "user" && e.awaitingEcho);
              if (shown >= 0) {
                return {
                  ...t,
                  entries: t.entries.map((e, i) =>
                    i === shown ? { ...(e as UserEntry), awaitingEcho: false } : e
                  ),
                };
              }
              // Not sent from the composer just now: a queued message omp has reached
              return {
                ...t,
                entries: [...finishStreamingEntries(t.entries), ...hydrateHistoryMessages([msg])],
              };
            });
          } else if (msg?.role === "assistant") {
            thinkingStartMap.current.delete(tabId);
            updateTab(tabId, (t) => ({
              ...t,
              ompState: { ...t.ompState, isStreaming: true },
              // Starts empty: omp repeats the content it opens with as the first delta
              entries: [
                ...finishStreamingEntries(t.entries),
                {
                  id: makeId("a"),
                  kind: "assistant",
                  text: "",
                  thinking: "",
                  toolCalls: [],
                  isStreaming: true,
                  modelName: typeof msg.model === "string" ? msg.model : undefined,
                  timestamp: Date.now(),
                },
              ],
            }));
          }
          return;
        }

        if (type === "message_update") {
          const ame = ev.assistantMessageEvent as Record<string, unknown> | undefined;
          const msg = ev.message as Record<string, unknown> | undefined;

          const now = Date.now();
          if (ame?.type === "thinking_delta" && !thinkingStartMap.current.has(tabId)) {
            thinkingStartMap.current.set(tabId, now);
          }
          const thinkingStart = thinkingStartMap.current.get(tabId);

          updateTab(tabId, (t) => ({
            ...t,
            entries: patchStreamingEntry(t.entries, (entry) => {
              const cur = { ...entry };
              if (ame) {
                const evType = String(ame.type ?? "");
                const delta = typeof ame.delta === "string" ? ame.delta : "";
                if (evType === "text_delta" && delta) {
                  cur.text += delta;
                  if (thinkingStart && !cur.thinkingDurationMs) {
                    cur.thinkingDurationMs = now - thinkingStart;
                  }
                } else if (evType === "thinking_delta" && delta) {
                  cur.thinking += delta;
                } else if (evType === "thinking_end" && thinkingStart) {
                  cur.thinkingDurationMs = now - thinkingStart;
                }
              } else if (msg && msg.role === "assistant") {
                cur.text = extractText(msg.content) || cur.text;
                cur.thinking = extractThinking(msg.content) || cur.thinking;
              }
              return cur;
            }),
          }));
          return;
        }

        if (type === "message_end") {
          const msg = ev.message as Record<string, unknown> | undefined;
          if (msg && msg.role === "assistant") {
            const stop = describeStop(msg);
            updateTab(tabId, (t) => {
              const entries = patchStreamingEntry(t.entries, (cur) => ({
                ...cur,
                text: extractText(msg.content) || cur.text,
                thinking: extractThinking(msg.content) || cur.thinking,
                thinkingDurationMs:
                  extractThinkingDuration(msg.content) ?? cur.thinkingDurationMs,
                modelName: typeof msg.model === "string" ? msg.model : cur.modelName,
              }));
              return {
                ...t,
                entries: stop
                  ? [...finishStreamingEntries(entries), notice(stop.text, stop.level)]
                  : entries,
              };
            });
          }
          return;
        }

        if (type === "tool_execution_start") {
          const toolCallId = String(ev.toolCallId ?? makeId("tc"));
          const toolName = String(ev.toolName ?? "tool");
          const args = (ev.args ?? {}) as Record<string, unknown>;

          updateTab(tabId, (t) => ({
            ...t,
            entries: patchStreamingEntry(t.entries, (cur) => {
              const nextTool: ToolCallItem = {
                id: toolCallId,
                toolName,
                args,
                status: "running",
                output: "",
                startedAt: Date.now(),
              };
              return {
                ...cur,
                toolCalls: cur.toolCalls.some((tc) => tc.id === toolCallId)
                  ? cur.toolCalls.map((tc) => (tc.id === toolCallId ? nextTool : tc))
                  : [...cur.toolCalls, nextTool],
              };
            }),
          }));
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

        if (type === "turn_end") {
          // One model reply and its tools are done; the run itself goes on until agent_end
          updateTab(tabId, (t) => ({ ...t, entries: finishStreamingEntries(t.entries) }));
          return;
        }

        if (type === "agent_end") {
          updateTab(tabId, (t) => ({
            ...t,
            ompState: { ...t.ompState, isStreaming: false },
            entries: finishStreamingEntries(t.entries).map((entry) =>
              entry.kind === "assistant" && entry.toolCalls.some((tc) => tc.status === "running")
                ? {
                    ...entry,
                    toolCalls: entry.toolCalls.map((tc) =>
                      tc.status === "running"
                        ? {
                            ...tc,
                            status: "error" as const,
                            output: tc.output || "Interrupted",
                            finishedAt: Date.now(),
                          }
                        : tc
                    ),
                  }
                : entry
            ),
          }));
          scheduleSync(tabId);
          void refreshGitForTab(tabId);
          void refreshSessions();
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

          if (method === "cancel") {
            // omp withdrew a request: the run was stopped, or the request timed out
            updateTab(tabId, (t) => ({
              ...t,
              pendingUiRequests: t.pendingUiRequests.filter((r) => r.id !== ev.targetId),
            }));
            return;
          }

          if (
            method === "setWidget" ||
            method === "setStatus" ||
            method === "setTitle" ||
            method === "setWorkingMessage" ||
            method === "setHeader" ||
            method === "setFooter" ||
            method === "setToolsExpanded" ||
            method === "setEditorComponent"
          ) {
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

          const autoValue = autoApprovalValue(tabSnapshot.permissionMode, ev, tabSnapshot.cwd);
          if (autoValue !== null) {
            void sendRawRpc(tabId, { type: "extension_ui_response", id, value: autoValue });
            return;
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
        rejectPendingRpc(tabId, "omp exited");
        updateTab(tabId, (t) => ({
          ...t,
          ompState: { ...t.ompState, isStreaming: false },
          entries: finishStreamingEntries(t.entries),
          pendingUiRequests: [],
          queuedPrompts: [],
          switchingModel: null,
          connectionStatus: t.connectionStatus === "error" ? "error" : "disconnected",
        }));
      }
    ).then((fn) => {
      if (!mounted) {
        fn();
      } else {
        cleanup = fn;
      }
      resolveReady?.();
    });

    return () => {
      mounted = false;
      resolveReady?.();
      cleanup?.();
    };
  }, [
    addNotice,
    appendLog,
    loadHistory,
    refreshGitForTab,
    refreshModels,
    refreshSessions,
    rejectPendingRpc,
    requestRpc,
    requestSyncState,
    scheduleSync,
    sendRawRpc,
    setOmpPlanMode,
    updateTab,
  ]);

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
        Boolean(opts?.isWorktree),
        settingsRef.current.defaultPermissionMode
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

  const closeTab = useCallback(
    async (tabId: string) => {
      const open = tabsRef.current;
      const idx = open.findIndex((t) => t.id === tabId);
      if (idx < 0) return;
      const remaining = open.filter((t) => t.id !== tabId);
      const replacement =
        remaining.length === 0
          ? createEmptyTab(
              open[idx].cwd,
              "New session",
              false,
              settingsRef.current.defaultPermissionMode
            )
          : null;

      rejectPendingRpc(tabId, "The tab was closed");
      setTabs((prev) => {
        const next = prev.filter((t) => t.id !== tabId);
        return replacement && next.length === 0 ? [replacement] : next;
      });
      if (replacement) setActiveTabId(replacement.id);
      else if (activeTabIdRef.current === tabId) {
        setActiveTabId(remaining[Math.max(0, idx - 1)].id);
      }

      await ompStopSession(tabId);
      sendChains.current.delete(tabId);
      planSwitches.current.delete(tabId);
      modeBeforePlan.current.delete(tabId);
      if (replacement) await bootTabOmp(replacement.id, replacement.cwd);
    },
    [bootTabOmp, rejectPendingRpc]
  );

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
      const cur = tabsRef.current.find((t) => t.id === tabId);
      if (!cur || cur.permissionMode === mode) return;
      if (mode === "plan") modeBeforePlan.current.set(tabId, cur.permissionMode);

      // Requests already on screen that the new mode accepts are answered now
      const answers = new Map<string, string>();
      for (const req of cur.pendingUiRequests) {
        const value = autoApprovalValue(mode, req.raw, cur.cwd);
        if (value !== null) answers.set(req.id, value);
      }
      updateTab(tabId, (t) => ({
        ...t,
        permissionMode: mode,
        pendingUiRequests: t.pendingUiRequests.filter((r) => !answers.has(r.id)),
      }));
      if (cur.connectionStatus !== "ready") return;
      for (const [id, value] of answers) {
        void sendRawRpc(tabId, { type: "extension_ui_response", id, value });
      }
      if ((mode === "plan") !== (cur.permissionMode === "plan")) {
        void setOmpPlanMode(tabId, mode === "plan");
      }
    },
    [sendRawRpc, setOmpPlanMode, updateTab]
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
      if (e.defaultPrevented) return;
      const mod = e.metaKey || e.ctrlKey;
      // Ctrl+W, Ctrl+K, Esc… belong to the shell while the terminal has focus
      if (
        !e.metaKey &&
        e.key.toLowerCase() !== "j" &&
        (e.target as HTMLElement | null)?.closest?.(".xterm")
      ) {
        return;
      }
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

  const restartTab = useCallback(
    async (tabId: string, opts?: { model?: string }) => {
      const cur = tabsRef.current.find((t) => t.id === tabId);
      if (!cur?.cwd) return;
      // Pick the conversation up where it was; one with no messages has no file to resume
      const { sessionFile, model, configuredThinkingLevel } = cur.ompState;
      const resumePath =
        sessionFile && cur.entries.some(isSentToModel) ? sessionFile : undefined;
      await ompStopSession(tabId);
      await bootTabOmp(tabId, cur.cwd, {
        resumePath,
        model: opts?.model ?? (!resumePath && model ? modelSelector(model) : undefined),
        thinking: resumePath || opts?.model ? undefined : configuredThinkingLevel,
      });
    },
    [bootTabOmp]
  );

  const reconnectOmp = useCallback(
    async (opts?: { model?: string }) => {
      const tabId = activeTabIdRef.current;
      setOmpDetectInfo(await ompDetect(settingsRef.current.ompPath || undefined));
      await restartTab(tabId, opts);
    },
    [restartTab]
  );

  const restartIdleSessions = useCallback(async () => {
    setOmpDetectInfo(await ompDetect(settingsRef.current.ompPath || undefined));
    const isBusy = (t: SessionTab) =>
      Boolean(t.ompState.isStreaming || t.ompState.isCompacting) || t.pendingUiRequests.length > 0;
    const open = tabsRef.current.filter((t) => t.connectionStatus === "ready");
    await Promise.all(open.filter((t) => !isBusy(t)).map((t) => restartTab(t.id)));
    return open.filter(isBusy).length;
  }, [restartTab]);

  const sendPrompt = useCallback(
    async (
      message: string,
      mode: "prompt" | "steer" | "follow_up" = "prompt",
      images?: ImageAttachment[]
    ) => {
      const trimmed = message.trim();
      if (!trimmed && (!images || images.length === 0)) return false;
      const tabId = activeTabIdRef.current;
      const cur = tabsRef.current.find((t) => t.id === tabId);
      if (!cur || cur.connectionStatus !== "ready") return false;

      const entryId = makeId("u");
      const show = (extra: Partial<UserEntry>) =>
        updateTab(tabId, (t) => ({
          ...t,
          entries: [
            ...t.entries,
            { id: entryId, kind: "user", text: trimmed, timestamp: Date.now(), ...extra },
          ],
        }));
      const patchShown = (extra: Partial<UserEntry>) =>
        updateTab(tabId, (t) => ({
          ...t,
          entries: t.entries.map((e) =>
            e.id === entryId && e.kind === "user" ? { ...e, ...extra } : e
          ),
        }));

      // !bash shortcut
      if (trimmed.startsWith("!") && trimmed.length > 1) {
        show({ local: true });
        try {
          await sendRawRpc(tabId, {
            id: makeId("bash"),
            type: "bash",
            command: trimmed.slice(1).trim(),
          });
          return true;
        } catch (err) {
          addNotice(tabId, errorText(err), "error");
          return false;
        }
      }

      const payload = {
        message: trimmed,
        ...(images && images.length > 0
          ? {
              images: images.map((img) => ({
                type: "image",
                mimeType: img.mimeType,
                data: img.base64,
              })),
            }
          : {}),
      };

      // While a run is going omp queues the message, reports it in `queue_update`, and sends
      // it back as a user message once the model gets to it.
      if (cur.ompState.isStreaming) {
        const type = mode === "steer" ? "steer" : "follow_up";
        try {
          await requestRpc(tabId, { type, ...payload }, 0);
          return true;
        } catch (err) {
          addNotice(tabId, errorText(err), "error");
          return false;
        }
      }

      const isCommand = trimmed.startsWith("/");
      show({
        images: images?.map((img) => ({ name: img.name, dataUrl: img.dataUrl })),
        checkpointId: makeId("cp"),
        awaitingEcho: true,
      });
      updateTab(tabId, (t) => ({
        ...t,
        title: !isCommand && t.title === "New session" ? trimmed.slice(0, 64) || t.title : t.title,
        ompState: { ...t.ompState, isStreaming: isCommand ? t.ompState.isStreaming : true },
      }));

      try {
        const result = await requestRpc<{ agentInvoked?: boolean } | undefined>(
          tabId,
          { type: "prompt", ...payload },
          0
        );
        if (result?.agentInvoked === false) {
          // A command omp ran itself: the model never saw it, but it may have changed settings
          patchShown({ local: true, awaitingEcho: false });
          if (!isCommand) {
            updateTab(tabId, (t) => ({ ...t, ompState: { ...t.ompState, isStreaming: false } }));
          }
          scheduleSync(tabId);
        }
        return true;
      } catch (err) {
        patchShown({ local: true, awaitingEcho: false });
        updateTab(tabId, (t) => ({ ...t, ompState: { ...t.ompState, isStreaming: false } }));
        addNotice(tabId, errorText(err), "error");
        return false;
      }
    },
    [addNotice, requestRpc, scheduleSync, sendRawRpc, updateTab]
  );

  const removeQueuedPrompt = useCallback(
    (id: string) => {
      const tabId = activeTabIdRef.current;
      const queued = tabsRef.current
        .find((t) => t.id === tabId)
        ?.queuedPrompts.find((q) => q.id === id);
      if (!queued) return;
      requestRpc(tabId, {
        type: "remove_queued_message",
        message: queued.text,
        queue: queued.queue,
      })
        .catch((err) => addNotice(tabId, errorText(err), "error"))
        .finally(() => scheduleSync(tabId));
    },
    [addNotice, requestRpc, scheduleSync]
  );

  const abortTurn = useCallback(async () => {
    const tabId = activeTabIdRef.current;
    await sendRawRpc(tabId, { id: makeId("abort"), type: "abort" }).catch(() => {});
  }, [sendRawRpc]);

  const selectModel = useCallback(
    async (provider: string, modelId: string) => {
      const tabId = activeTabIdRef.current;
      const cur = tabsRef.current.find((t) => t.id === tabId);
      const selector = modelSelector({ provider, id: modelId });
      if (cur?.connectionStatus !== "ready") return;
      if (cur.ompState.model && modelSelector(cur.ompState.model) === selector) return;
      updateTab(tabId, (t) => ({ ...t, switchingModel: selector }));
      try {
        const model = await requestRpc<ModelInfo>(tabId, { type: "set_model", provider, modelId });
        updateTab(tabId, (t) => ({ ...t, ompState: { ...t.ompState, model } }));
        // The new model brings its own effort levels and context window
        await Promise.all([requestSyncState(tabId), refreshModels(tabId)]);
      } catch (err) {
        addNotice(tabId, `Could not switch model: ${errorText(err)}`, "error");
      } finally {
        updateTab(tabId, (t) =>
          t.switchingModel === selector ? { ...t, switchingModel: null } : t
        );
      }
    },
    [addNotice, refreshModels, requestRpc, requestSyncState, updateTab]
  );

  const selectThinkingLevel = useCallback(
    async (level: string) => {
      const tabId = activeTabIdRef.current;
      try {
        await requestRpc(tabId, { type: "set_thinking_level", level });
      } catch (err) {
        addNotice(tabId, `Could not change effort: ${errorText(err)}`, "error");
      }
      // omp clamps the level to what the model supports, so show what it settled on
      await requestSyncState(tabId);
    },
    [addNotice, requestRpc, requestSyncState]
  );

  const respondToUiRequest = useCallback(
    async (id: string, response: Record<string, unknown>) => {
      const tabId =
        tabsRef.current.find((t) => t.pendingUiRequests.some((r) => r.id === id))?.id ??
        activeTabIdRef.current;
      await sendRawRpc(tabId, {
        type: "extension_ui_response",
        id,
        ...response,
      });
      updateTab(tabId, (t) => ({
        ...t,
        pendingUiRequests: t.pendingUiRequests.filter((r) => r.id !== id),
      }));
      scheduleSync(tabId);
    },
    [scheduleSync, sendRawRpc, updateTab]
  );

  const rewindToCheckpoint = useCallback(
    async (checkpointId: string) => {
      const tabId = activeTabIdRef.current;
      const cur = tabsRef.current.find((t) => t.id === tabId);
      if (!cur) return;
      const sent = cur.entries.filter(isSentToModel);
      const index = sent.findIndex((e) => e.checkpointId === checkpointId);
      if (index < 0) return;

      try {
        if (cur.ompState.isStreaming) await requestRpc(tabId, { type: "abort" });
        const { messages } = await requestRpc<{
          messages: Array<{ entryId: string; text: string }>;
        }>(tabId, { type: "get_branch_messages" });
        const entryId = findBranchEntry(sent.map((e) => e.text), index, messages);
        if (!entryId) throw new Error("omp no longer has this message");

        // omp continues in a new session that ends just before the message
        const result = await requestRpc<{ text?: string; cancelled?: boolean }>(tabId, {
          type: "branch",
          entryId,
        });
        if (result?.cancelled) return;
        const entries = await loadHistory(tabId);
        updateTab(tabId, (t) => ({ ...t, entries, pendingUiRequests: [] }));
        setComposerDraft(sent[index].text);
        scheduleSync(tabId);
        void refreshSessions();
      } catch (err) {
        addNotice(tabId, `Could not rewind: ${errorText(err)}`, "error");
      }
    },
    [addNotice, loadHistory, refreshSessions, requestRpc, scheduleSync, updateTab]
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
          type: "set_session_name",
          name: clean,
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
        lines.push(`## Sangi-omp\n`);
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
        modelRows: activeTab.modelRows,
        recentModelCount: activeTab.recentModelCount,
        switchingModel: activeTab.switchingModel,
        availableCommands: activeTab.availableCommands,
        todoPhases: activeTab.todoPhases,
        gitStatus: activeTab.gitStatus,
        entries: activeTab.entries,
        pendingUiRequests: activeTab.pendingUiRequests,
        checkpoints,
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
        restartIdleSessions,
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
