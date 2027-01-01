import { needsImages, restoreImages } from "../lib/historyImages";
import { HistoryBusy, HistoryReader } from "../lib/historyReader";
import {
  applySelections, forgetPreferences, preferencesOf, rememberPreferences,
  savedPreferences, type SessionPreferences,
} from "../lib/sessionPreferences";
import { flushSync } from "react-dom";
import { McpWorkspace, type Call } from "../lib/mcp";
import { attachment, trackWorkspace, host, watchHost } from "../lib/workspaceHost";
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
  getGitDiff,
  getGitStatus,
  getProjectRoot,
  getWorktreeReview,
  shareProjectMemory,
  gitCreateWorktree,
  mergeWorktree,
  removeWorktree,
  listSavedSessions,
  listSessionAgents,
  readSessionAgent,
  ompDetect,
  ompSendRpc,
  ompStartSession,
  ompStopSession,
  ompUpdateAgents,
  pickWorkspaceFolder,
  subscribeMenu,
  subscribeOmpEvents,
  writeWorkspaceFile,
} from "../lib/tauri";
import { inSangi, parseExtraEnv } from "../lib/format";
import { clockRun } from "../lib/activity";
import { arrive, nextPlace, visit, withoutGone, type Place, type Trail } from "../lib/places";
import { isPanelShortcut } from "../lib/terminals";
import { isImeKey, isMod, travelKey } from "../lib/input";
import { holds } from "../components/Popover";
import { isMacPlatform } from "../lib/platform";
import { BLOCKED_FLOW, flowPrompt, needsTaskTool } from "../lib/flow";
import { attemptBranch, isBusy, samePath } from "../lib/orchestration";
import { parseProjects, patchProject, projectKey, type ProjectSettings } from "../lib/projects";
import {
  applyLifecycle,
  applyProgress,
  endAll,
  isRunning,
  relayPrompt,
  restoreAgents,
  type AgentTranscript,
} from "../lib/subagents";
import { noteOf, withoutNote } from "../lib/planChat";
import { withPlan } from "../lib/plans";
import { flowModels, readyMembers, sessionOverlay, teamFiles } from "../lib/team";
import { DEFAULT_SETTINGS, mergeAppSettings } from "../lib/brandThemes";
import { lastWords, refusesPreset, type PrintedLine } from "../lib/startProblems";
import { needsProgram, parseReport } from "../lib/localAgents";
import { agentModels } from "../lib/localTools";
import { useLocalAgents } from "./useLocalAgents";
import { useBrowser, type BrowserStore } from "./useBrowser";
import { useTerminals, type TerminalsStore } from "./useTerminals";
import { splitPicked } from "../lib/browser";
import { BROWSER_TOOLS, isBrowserTool } from "../lib/browserTools";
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
  withdrawnMessages,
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
  FlowPlan,
  WorktreeMergeResult,
} from "../types/omp";

const STORAGE_WORKSPACES = "sangi_omp_workspaces_v1";
const STORAGE_ACTIVE_WORKSPACE = "sangi_omp_active_workspace_v1";
const STORAGE_THEME = "sangi_omp_theme_v1";
const STORAGE_SETTINGS = "sangi_omp_settings_v2";
const STORAGE_PANELS = "sangi_omp_open_panels_v1";
const STORAGE_PINNED = "sangi_omp_pinned_sessions_v1";
const STORAGE_PROJECTS = "sangi_omp_projects_v1";
const STORAGE_SESSION_DIRS = "sangi_omp_session_dirs_v1";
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

/** Extra folders of each session, by session ID. */
function readSessionDirs(): Record<string, string[]> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_SESSION_DIRS) ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function makeId(prefix = "id"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

type AssistantEntry = Extract<ChatEntry, { kind: "assistant" }>;
type UserEntry = Extract<ChatEntry, { kind: "user" }>;

/** The conversation a tab holds now. */
const sessionOf = (tab: SessionTab) => tab.mcpId ?? tab.id;

export const isSentToModel = (e: ChatEntry): e is UserEntry => e.kind === "user" && !e.local;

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

const PRESET_NOTICE = "Sangi could not use the model preset ";
const isPresetNotice = (e: ChatEntry) =>
  e.kind === "system_notice" && e.text.startsWith(PRESET_NOTICE);

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** What a session is started with. */
interface BootOptions {
  preferences?: SessionPreferences;
  resumePath?: string;
  importFrom?: "claude" | "codex" | "agy";
  model?: string;
  thinking?: string;
  extraDirs?: string[];
  extraModels?: string[];
  /** Sent as soon as omp is ready. */
  firstPrompt?: { text: string; images?: ImageAttachment[] };
  /** A model preset omp quit over. The session starts without it. */
  refusedPreset?: string;
}

interface Boot {
  historyDeferred?: "full" | "images";
  opts: BootOptions;
  nested: boolean;
  /** The model preset omp was given. */
  preset?: string;
  /** The one in the settings, when omp was not given it because it refused it before. */
  sparedPreset?: string;
  started?: boolean;
  keepSelections?: SessionPreferences;
  effort?: string;
}

const withoutMessage = (live: SessionTab["liveAgent"]) =>
  live && { ...live, message: null, version: live.version + 1 };

/** A tab whose omp is gone: nothing in it is still going on. */
const disconnected = (t: SessionTab): SessionTab => ({
  ...t,
  ompState: { ...t.ompState, isStreaming: false, isCompacting: false },
  entries: finishStreamingEntries(t.entries),
  subagents: endAll(t.subagents),
  liveAgent: withoutMessage(t.liveAgent),
  awaitingAgents: false,
  pendingUiRequests: [],
  queuedPrompts: [],
  switchingModel: null,
  connectionStatus: "disconnected",
});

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
    extraDirs: [],
    subagents: [],
    team: [],
    review: null,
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

export type InspectorTab = "changes" | "plan" | "files" | "agents" | "session";
export type MainView = "chat" | "board" | "flow" | "new";

export interface NewTask {
  permissionMode?: PermissionMode;
  prompt: string;
  /** "provider/model" of each attempt; an empty entry leaves the choice to omp. */
  models: string[];
  /** Gives each attempt its own copy of the repository. */
  isolated: boolean;
  /** Where to start it; the folder of the active session by default. */
  cwd?: string;
  flow?: FlowPlan;
  /** What to call it, instead of its first words. */
  title?: string;
  /** The key of the project whose plan it helps the user to write. */
  planFor?: string;
}

export type SettingsSection =
  | "general"
  | "project"
  | "appearance"
  | "terminal"
  | "accounts"
  | "tools"
  | "harness"
  | "updates"
  | "about";

export interface AppContextValue {
  theme: "dark" | "light";
  toggleTheme: () => void;
  sidebarOpen: boolean;
  setSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  sidebarMadeRoom: React.RefObject<boolean>;
  inspectorOpen: boolean;
  setInspectorOpen: React.Dispatch<React.SetStateAction<boolean>>;
  inspectorTab: InspectorTab;
  setInspectorTab: React.Dispatch<React.SetStateAction<InspectorTab>>;
  terminals: TerminalsStore;
  browser: BrowserStore;
  /** What fills the space between the sidebar and the inspector. */
  mainView: MainView;
  setMainView: React.Dispatch<React.SetStateAction<MainView>>;
  /** The session whose changes the board shows. */
  reviewing: string | null;
  openBoard: (review?: string | null) => void;
  /** The session whose flow is shown; null for the designer. */
  flowTab: string | null;
  /** Shows the flow of a session, the designer for null, or without either what fits best. */
  openFlow: (tabId?: string | null) => void;
  /** The chat that wrote the plan of a project no longer does, as it has another one now. */
  detachPlanner: (project: string) => void;
  /** Shows how to start an orchestration, or goes back to where the user was. */
  openNew: (open?: boolean) => void;
  /** Goes from the chat to the board or flow that was open last, and back. */
  toggleOrchestrator: () => void;
  /** Through the screens the user has been to. */
  travel: (step: -1 | 1) => void;
  canGoBack: boolean;
  canGoForward: boolean;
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
  /** Starts a task in one new session per model, in the background. Resolves to their tab IDs. */
  startTask: (task: NewTask) => Promise<string[]>;
  setTabFlow: (tabId: string, flow: FlowPlan) => void;
  /** The agent whose chat fills the chat area instead of the session's own. */
  openAgent: { tabId: string; agentId: string } | null;
  showAgent: (tabId: string, agentId: string | null) => void;
  /** What an agent wrote after `fromByte`, also for one from an earlier run of omp. */
  loadAgentTranscript: (tabId: string, agentId: string, fromByte: number) => Promise<AgentTranscript>;
  /** Writes to an agent. Says whether it went there directly or through the lead; "shown" when
   * its chat already has the message. */
  messageAgent: (
    tabId: string,
    agentId: string,
    message: string
  ) => Promise<"direct" | "relayed" | "shown">;
  /** False when the agent had already finished. */
  stopAgent: (tabId: string, agentId: string) => Promise<boolean>;
  /** Stops the lead and every agent it started. */
  stopEverything: (tabId: string) => Promise<void>;
  /** Merges a worktree session's work into the main checkout. */
  mergeSession: (tabId: string) => Promise<WorktreeMergeResult>;
  /** Closes a worktree session and deletes its copy; `force` also drops unmerged work. */
  removeSessionWorktree: (tabId: string, force: boolean) => Promise<void>;

  // Workspaces
  workspaces: string[];
  activeWorkspace: string;
  selectWorkspace: (path: string) => Promise<void>;
  addWorkspaceViaDialog: () => Promise<void>;
  removeWorkspace: (path: string) => void;
  /** Settings of the project the active session belongs to. */
  project: ProjectSettings;
  updateProject: (path: string, patch: ProjectSettings) => void;
  /** Chooses the branch the active session's worktree will start from. */
  setWorktreeBase: (branch: string | undefined) => void;
  /** Lets the active session work in another folder too; asks for one. */
  addSessionDir: () => Promise<void>;
  removeSessionDir: (path: string) => Promise<void>;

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
  /** Models an agent can be given, which includes those only their provider's own program runs. */
  agentModels: ModelInfo[];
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
  composerImages: ImageAttachment[];
  setComposerImages: React.Dispatch<React.SetStateAction<ImageAttachment[]>>;
  insertIntoComposer: (snippet: string) => void;
  refreshGitStatus: () => Promise<void>;
  startFreshSession: (cwdOverride?: string) => Promise<void>;
  resumeSavedSession: (session: SavedSessionSummary, inNewTab?: boolean) => Promise<void>;
  importExternalSession: (source: "claude" | "codex" | "agy") => Promise<void>;
  /** Restarts omp on the same conversation, optionally on another "provider/model". */
  reconnectOmp: (opts?: { model?: string; tabId?: string }) => Promise<void>;
  /** Moves idle sessions to a newly installed omp. Resolves to how many are still running. */
  restartIdleSessions: () => Promise<number>;
  /** Resolves to false when the message could not be handed to omp. */
  sendPrompt: (
    message: string,
    mode?: "prompt" | "steer" | "follow_up",
    images?: ImageAttachment[]
  ) => Promise<boolean>;
  sendPromptTo: (
    tabId: string,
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
  /** Sends an omp command to a tab and resolves to its answer. */
  requestRpc: <T>(tabId: string, payload: Record<string, unknown>) => Promise<T>;
}

const AppContext = createContext<AppContextValue | null>(null);

const joinDraft = (...texts: string[]) => texts.filter((text) => text.trim()).join("\n\n");

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = localStorage.getItem(STORAGE_THEME);
    return saved === "light" ? "light" : "dark";
  });

  const [savedPanels] = useState<{ sidebar?: boolean; inspector?: boolean }>(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_PANELS) ?? "{}") ?? {};
    } catch {
      return {};
    }
  });
  const [sidebarOpen, setSidebarOpen] = useState(savedPanels.sidebar !== false);
  /** The sidebar made room by itself, and comes back once there is enough of it. */
  const sidebarMadeRoom = useRef(false);
  const [inspectorOpen, setInspectorOpen] = useState(savedPanels.inspector === true);
  useEffect(() => {
    localStorage.setItem(
      STORAGE_PANELS,
      JSON.stringify({ sidebar: sidebarOpen || sidebarMadeRoom.current, inspector: inspectorOpen })
    );
  }, [inspectorOpen, sidebarOpen]);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("changes");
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
  const restored = attachment?.snapshot;
  const [tabs, setTabs] = useState<SessionTab[]>(() => {
    const saved = restored?.tabs.slice() ?? [];
    for (const [id, cwd] of attachment?.running ?? []) {
      if (!saved.some(t => t.id === id)) {
        saved.push({ ...createEmptyTab(cwd, "Reconnected session"), id, connectionStatus: "ready" });
      }
    }
    return saved.length ? saved : [
      createEmptyTab(initialCwd, "New session", false, settings.defaultPermissionMode),
    ];
  });
  const [activeTabId, setActiveTabId] = useState<string>(() => restored?.active ?? tabs[0].id);

  const [savedSessions, setSavedSessions] = useState<SavedSessionSummary[]>([]);
  /** A folder that is being deleted, and the one whose terminals are shown instead. */
  const [leaving, setLeaving] = useState<{ from: string; to: string } | null>(null);
  const [projects, setProjects] = useState(() => parseProjects(localStorage.getItem(STORAGE_PROJECTS)));
  const [mainView, setView] = useState<MainView>(restored?.view ?? "chat");
  const leaveWide = useRef(() => {});
  /** Whatever is asked for is shown, also when the browser had taken its room. */
  const setMainView = useCallback((next: React.SetStateAction<MainView>) => {
    leaveWide.current();
    setView(next);
  }, []);

  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;

  const projectsRef = useRef(projects);
  projectsRef.current = projects;

  const [openAgent, setOpenAgent] = useState<AppContextValue["openAgent"]>(null);
  const openAgentRef = useRef(openAgent);
  const mainViewRef = useRef(mainView);
  mainViewRef.current = mainView;
  const [reviewing, setReviewing] = useState<string | null>(restored?.reviewing ?? null);
  const [flowTab, setFlowTab] = useState<string | null | undefined>(restored?.flowTab);
  const flowTabRef = useRef(flowTab);
  flowTabRef.current = flowTab;
  const lastOrchestrator = useRef<"board" | "flow">("board");
  /** When Escape last left an agent's chat. */
  const leftAgent = useRef(0);
  if (mainView === "board" || mainView === "flow") lastOrchestrator.current = mainView;

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const thinkingStartMap = useRef<Map<string, number>>(new Map());
  const pendingRpc = useRef<
    Map<string, { tabId: string; resolve: (data: unknown) => void; reject: (e: Error) => void }>
  >(new Map());
  /** Tasks of new sessions, sent once their omp is ready. */
  const firstPrompts = useRef(new Map<string, NonNullable<BootOptions["firstPrompt"]>>(restored?.prompts));
  /** The latest start of each open tab, and whether it got as far as showing its conversation. */
  const boots = useRef(new Map<string, Boot>());
  /** The last lines each tab's omp printed outside the protocol. */
  const printed = useRef(new Map<string, PrintedLine[]>());
  const closedTabs = useRef(new Set<string>());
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
  const terminals = useTerminals(
    leaving && samePath(activeTab.cwd, leaving.from) ? leaving.to : activeTab.cwd
  );
  const { setOpen: setTerminalOpen, closeFolder: closeTerminalsIn } = terminals;
  React.useLayoutEffect(() => {
    trackWorkspace(() => ({
      tabs, active: activeTabId, view: mainView, reviewing, flowTab, terminals: terminals.state,
      terminalOpen: terminals.open, prompts: [...firstPrompts.current],
    }));
  });

  const checkpoints = useMemo<SessionCheckpoint[]>(
    () =>
      activeTab.entries
        .filter(isSentToModel)
        // Going back to before a report is no use without the agent that gave it
        .filter((e) => e.checkpointId && !parseReport(e.text))
        .map((e, i) => ({
          id: e.checkpointId!,
          turnIndex: i + 1,
          label: withoutNote(e.text).slice(0, 72) || "(image)",
          timestamp: e.timestamp,
        })),
    [activeTab.entries]
  );

  const updateTab = useCallback((tabId: string, updater: (t: SessionTab) => SessionTab) => {
    setTabs((prev) =>
      prev.map((t) => (t.id === tabId ? clockRun(t, updater(t), Date.now()) : t))
    );
  }, []);

  // Bind async attachment and send callbacks to the tab that started them.
  const composerDraft = activeTab.composerDraft ?? "";
  const composerImages = activeTab.composerImages ?? [];
  const editDraft = useCallback((id: string, value: React.SetStateAction<string>) => {
    updateTab(id, (t) => ({
      ...t, composerDraft: typeof value === "function" ? value(t.composerDraft ?? "") : value,
    }));
  }, [updateTab]);
  const editImages = useCallback((id: string, value: React.SetStateAction<ImageAttachment[]>) => {
    updateTab(id, (t) => ({
      ...t, composerImages: typeof value === "function" ? value(t.composerImages ?? []) : value,
    }));
  }, [updateTab]);
  const setComposerDraft = useCallback((value: React.SetStateAction<string>) =>
    editDraft(activeTab.id, value), [activeTab.id, editDraft]);
  const setComposerImages = useCallback((value: React.SetStateAction<ImageAttachment[]>) =>
    editImages(activeTab.id, value), [activeTab.id, editImages]);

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
                reject(new Error(`Sangi did not answer ${String(payload.type)} in time`));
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

  const {
    browser,
    supportedRef: browserSupported,
    runTool: runBrowserTool,
    answerAsk: answerSite,
    allowAll: allowSites,
    dropTab: closePagesOf,
    onKey: onPageKey,
    wantsPane,
  } = useBrowser({ tabsRef, settingsRef, updateTab, updateSettings: (next) => updateSettings(next) });
  const setBrowserOpen = browser.setOpen;
  const browserRef = useRef(browser);
  browserRef.current = browser;
  leaveWide.current = () => browser.setWide(false);
  /** The browser asks for sites itself, but only while its tools are the app's. */
  const asksItself = useCallback(
    (tool: string) =>
      browserSupported.current && settingsRef.current.browserTools && isBrowserTool(tool),
    [browserSupported]
  );

  const local = useLocalAgents({
    tabsRef,
    settingsRef,
    updateTab,
    addNotice,
    requestRpc,
    sendRawRpc,
    browserTools: () =>
      browserSupported.current && settingsRef.current.browserTools ? BROWSER_TOOLS : [],
    runBrowserTool,
  });
  const {
    agents: localAgents,
    cancelCall,
    onToolCall,
    registerTools,
    reportRead,
    takeBack,
    transcript: localTranscript,
    updateTools,
  } = local;

  useEffect(updateTools, [browser.supported, settings.browserTools, updateTools]);

  // A program is told its permissions when it starts, so a stricter mode has to reach it here
  // A tab can host many conversations. Wait for OMP's confirmed identity
  // and avoid storage writes on every streamed token or Git refresh.
  const lastPreferences = useRef(new Map<string, string>());
  const deletedSessions = useRef(new Set<string>());
  React.useLayoutEffect(() => {
    const current = new Map<string, string>();
    for (const tab of tabs) {
      const path = tab.ompState.sessionFile;
      const prefs = preferencesOf(tab);
      if (!path || !prefs || deletedSessions.current.has(projectKey(path))) continue;
      const keep = boots.current.get(tab.id)?.keepSelections;
      if (keep?.id === prefs.id) {
        prefs.model = keep.model;
        prefs.thinking = keep.thinking;
      }
      const signature = JSON.stringify([path, prefs]);
      current.set(tab.id, signature);
      if (lastPreferences.current.get(tab.id) === signature) continue;
      try {
        rememberPreferences(path, prefs, localStorage);
      } catch {
        addNotice(tab.id, "Could not save session preferences on this device.", "warn");
      }
    }
    lastPreferences.current = current;
  }, [tabs, addNotice]);

  const modes = tabs.map((t) => `${t.id}:${t.permissionMode}`).join();
  useEffect(() => {
    // Not for a mode that Shift+Tab only passes through
    const timer = setTimeout(() => {
      for (const tab of tabsRef.current) void localAgents.restrict(tab.id, tab.permissionMode);
    }, 1000);
    return () => clearTimeout(timer);
  }, [localAgents, modes]);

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
      const review = status.isGitRepo ? await getWorktreeReview(target).catch(() => null) : null;
      updateTab(tabId, (t) =>
        // The tab may have moved to another folder meanwhile
        t.cwd === target
          ? {
              ...t,
              gitStatus: status,
              review,
              isWorktree: review !== null,
              // Until it has something new to merge
              merged: t.merged && review !== null && review.files.length === 0,
            }
          : t
      );
    },
    [updateTab]
  );

  const refreshSessions = useCallback(async () => {
    // The native reader already summarizes every file before truncation.
    // Keep every project searchable, even when one has 100 recent sessions.
    const list = await listSavedSessions(undefined, null);
    setSavedSessions(list);
  }, []);

  /** Resolves to the file of the session omp is on. */
  const requestSyncState = useCallback(
    async (tabId: string) => {
      const generation = boots.current.get(tabId);
      const [state, stats] = await Promise.allSettled([
        requestRpc<OmpSessionState>(tabId, { type: "get_state" }),
        requestRpc<SessionStats>(tabId, { type: "get_session_stats" }),
      ]);
      updateTab(tabId, (t) => {
        if (boots.current.get(tabId) !== generation) return t;
        const next = { ...t };
        if (stats.status === "fulfilled" && stats.value) next.sessionStats = stats.value;
        if (state.status !== "fulfilled" || !state.value) return next;
        // omp sends every tool's definition and its whole system prompt along
        const { dumpTools, systemPrompt, ...s } = state.value as OmpSessionState & {
          dumpTools?: Array<{ name?: string }>;
          systemPrompt?: unknown;
        };
        // A prompt on its way counts as work before omp has begun with it
        const sending = t.ompState.isStreaming && t.entries.some((e) => e.kind === "user" && e.awaitingEcho);
        next.ompState = {
          ...s,
          isStreaming: s.isStreaming || sending,
          canStartAgents: Array.isArray(dumpTools)
            ? dumpTools.some((tool) => tool.name === "task")
            : undefined,
        };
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
      return state.status === "fulfilled" ? state.value?.sessionFile : undefined;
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

  /**
   * Stops the lead and takes back what it has not read, which would start it again or be lost:
   * agents' reports for the next prompt, and the user's messages into the composer.
   */
  const stopLead = useCallback(
    async (tabId: string) => {
      const unread = () =>
        (tabsRef.current.find((t) => t.id === tabId)?.entries ?? []).filter(
          (e): e is UserEntry => e.kind === "user" && !!e.awaitingEcho && !e.text.startsWith("/")
        );
      const before = new Set(unread().map((e) => e.id));
      localAgents.hold(tabId);
      let queue: unknown;
      try {
        queue = await requestRpc(tabId, { type: "abort_and_restore_queue" });
      } catch {
        // Versions of omp without it
        await requestRpc(tabId, { type: "abort" });
      }
      // What omp said just before its answer has to be in the chat first
      await new Promise((resolve) => setTimeout(resolve, 50));
      takeBack(tabId);
      const queued = withdrawnMessages(queue).filter((m) => !parseReport(m.text));
      // omp drops a prompt it was still preparing without a word
      const dropped = unread().filter((e) => before.has(e.id));
      const gone = new Set(dropped.map((e) => e.id));
      updateTab(tabId, (t) => ({ ...t, entries: t.entries.filter((e) => !gone.has(e.id)) }));
      scheduleSync(tabId);
      const back = [
        ...dropped
          .filter((e) => !queued.some((m) => m.text === e.text))
          .map((e) => ({ text: e.text, images: (e.images ?? []).map((i) => i.dataUrl) })),
        ...queued.map((m) => ({
          text: m.text,
          images: m.images.map((i) => `data:${i.mimeType};base64,${i.data}`),
        })),
      ];
      if (back.length === 0) return;
      const texts = back.map((m) => withoutNote(m.text)).filter((text) => text.trim());
      const note = back.map((m) => noteOf(m.text)).find(Boolean);
      if (note) updateTab(tabId, (t) => ({ ...t, noteBack: note }));
      if (tabId !== activeTabIdRef.current) {
        addNotice(tabId, `Stopped before this was read:\n${texts.join("\n\n") || "an image"}`, "info");
        return;
      }
      editDraft(tabId, (draft) => joinDraft(...texts, draft));
      const images = back.flatMap((m) => m.images).map((dataUrl) => ({
        id: makeId("img"),
        name: "image",
        mimeType: dataUrl.slice(5, dataUrl.indexOf(";")),
        dataUrl,
        base64: dataUrl.slice(dataUrl.indexOf(",") + 1),
      }));
      editImages(tabId, (cur) => [...images, ...cur]);
    },
    [addNotice, localAgents, requestRpc, scheduleSync, takeBack, updateTab]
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

  const [historyReader] = useState(() => new HistoryReader());
  const loadHistory = useCallback(
    async (tabId: string) => {
      const boot = boots.current.get(tabId);
      if (!boot) throw new Error("Session closed");
      const current = () => boots.current.get(tabId) === boot;
      try {
        const entries = await historyReader.load(boot, cmd => requestRpc(tabId, cmd), current);
        boot.historyDeferred = undefined;
        boot.started = true;
        return entries;
      } catch (err) {
        if (err instanceof HistoryBusy) boot.historyDeferred = "full";
        throw err;
      }
    },
    [historyReader, requestRpc]
  );

  const recoverHistory = useCallback((tabId: string, mode: "full" | "images" = "full") => {
    const boot = boots.current.get(tabId);
    if (!boot) return;
    void loadHistory(tabId).then(entries => {
      if (boots.current.get(tabId) !== boot) return;
      updateTab(tabId, t => ({
        ...t, entries: mode === "images" ? restoreImages(t.entries, entries)
          : [...entries, ...t.entries.filter(e => e.kind === "user" && e.awaitingEcho)],
      }));
    }).catch(err => {
      if (err instanceof HistoryBusy && mode === "images") boot.historyDeferred = mode;
      if (boots.current.get(tabId) === boot && !(err instanceof HistoryBusy)) {
        addNotice(tabId, "Could not restore history: " + errorText(err), "warn");
      }
    });
  }, [addNotice, loadHistory, updateTab]);

  const setOmpPlanMode = useCallback(
    async (tabId: string, enabled: boolean, verify = false) => {
      planSwitches.current.set(tabId, (planSwitches.current.get(tabId) ?? 0) + 1);
      try {
        await requestRpc(tabId, { type: "prompt", message: `/plan ${enabled ? "on" : "off"}` }, verify ? 8000 : 30000);
        if (verify) {
          const state = await requestRpc<OmpSessionState>(tabId, { type: "get_state" }, 5000);
          if (state.planModeEnabled !== enabled) throw Error("OMP did not confirm the Plan mode change.");
        }
      } catch (err) {
        if (verify) throw err;
        addNotice(tabId, `Could not turn plan mode ${enabled ? "on" : "off"}: ${errorText(err)}`, "error");
      } finally {
        planSwitches.current.set(tabId, (planSwitches.current.get(tabId) ?? 1) - 1);
        scheduleSync(tabId);
      }
    },
    [addNotice, requestRpc, scheduleSync]
  );

  /** Tells omp what to report of a session's agents: every word of them only while one is open. */
  const subscribeToAgents = useCallback(
    (tabId: string) => {
      const open = openAgentRef.current?.tabId === tabId;
      return requestRpc(tabId, {
        type: "set_subagent_subscription",
        level: open ? "events" : "progress",
      });
    },
    [requestRpc]
  );

  /** Lists the agents of a resumed session, which omp only knows from its files. */
  const restorePastAgents = useCallback(
    async (tabId: string, sessionFile: string | undefined) => {
      if (!sessionFile) return;
      try {
        const past = await listSessionAgents(sessionFile);
        updateTab(tabId, (t) =>
          t.ompState.sessionFile === sessionFile
            ? { ...t, subagents: restoreAgents(t.subagents, past) }
            : t
        );
      } catch (err) {
        addNotice(tabId, `Could not list this session's agents: ${errorText(err)}`, "warn");
      }
    },
    [addNotice, updateTab]
  );

  const showAgent = useCallback(
    (tabId: string, agentId: string | null) => {
      const before = openAgentRef.current;
      const next = agentId ? { tabId, agentId } : null;
      openAgentRef.current = next;
      setOpenAgent(next);
      if (next) {
        setActiveTabId(tabId);
        setMainView("chat");
      }
      updateTab(tabId, (t) => ({
        ...t,
        liveAgent: agentId
          ? { id: agentId, message: localAgents.live(tabId, agentId), version: 0 }
          : undefined,
      }));
      for (const id of new Set([before?.tabId, tabId])) {
        if (id) subscribeToAgents(id).catch(() => {});
      }
    },
    [localAgents, subscribeToAgents, updateTab]
  );

  const loadAgentTranscript = useCallback(
    async (tabId: string, agentId: string, fromByte: number): Promise<AgentTranscript> => {
      const own = await localTranscript(tabId, agentId);
      if (own) return own;
      const tab = tabsRef.current.find((t) => t.id === tabId);
      try {
        const read = await requestRpc<AgentTranscript>(tabId, {
          type: "get_subagent_messages",
          subagentId: agentId,
          fromByte,
        });
        return { ...read, reset: read.reset || fromByte === 0 };
      } catch (err) {
        // omp only knows the agents it started itself since it runs
        if (!tab?.ompState.sessionFile) throw err;
        const entries = await readSessionAgent(tab.ompState.sessionFile, agentId).catch(() => {
          throw err;
        });
        return { entries, nextByte: 0, reset: true };
      }
    },
    [localTranscript, requestRpc]
  );

  const eventsReadyRef = useRef<Promise<void>>(Promise.resolve());

  const bootTabOmp = useCallback(
    async (tabId: string, cwd: string, opts?: BootOptions) => {
      if (!cwd || closedTabs.current.has(tabId)) return;
      const boot: Boot = { opts: opts ?? {}, nested: settingsRef.current.nestedAgents };
      boots.current.set(tabId, boot);
      printed.current.delete(tabId);
      const isCurrent = () => boots.current.get(tabId) === boot;
      if (opts?.firstPrompt) firstPrompts.current.set(tabId, opts.firstPrompt);
      else firstPrompts.current.delete(tabId);
      rejectPendingRpc(tabId, "Sangi was restarted");
      localAgents.dropTab(tabId);
      const team = settingsRef.current.team.filter((m) => !needsProgram(m.model));
      updateTab(tabId, (t) => ({
        ...t,
        cwd,
        permissionMode: opts?.preferences ? "ask" : t.permissionMode,
        extraDirs: opts?.extraDirs ?? [],
        subagents: endAll(opts?.resumePath && t.ompState.sessionFile === opts.resumePath ? t.subagents : []),
        team,
        awaitingAgents: false,
        connectionStatus: "connecting",
        connectionError: null,
        pendingUiRequests: [],
        todoPhases: [],
        queuedPrompts: [],
        switchingModel: null,
        ompState: {
          sessionFile: opts?.resumePath,
          isStreaming: false,
          isCompacting: false,
        },
        entries: finishStreamingEntries(t.entries.filter((e) => !isPresetNotice(e))),
        liveAgent: withoutMessage(t.liveAgent),
      }));

      try {
        // Ensure Tauri `omp-event` listeners are attached before spawning `omp`
        await eventsReadyRef.current;
        const s = settingsRef.current;
        // A saved conversation carries its own model and effort: the defaults are for new ones
        const fresh = !opts?.resumePath && !opts?.importFrom;
        const projectRoot = await getProjectRoot(cwd).catch(() => cwd);
        const memory = Boolean(projectsRef.current[projectKey(projectRoot)]?.memory);
        updateTab(tabId, (t) => ({ ...t, projectRoot, memory }));
        if (memory && projectKey(projectRoot) !== projectKey(cwd)) {
          // Lessons of a session that was cut off come home before the project's replace them
          await shareProjectMemory(projectRoot, cwd, s.profile, true)
            .then(() => shareProjectMemory(projectRoot, cwd, s.profile, false))
            .catch((err) => addNotice(tabId, errorText(err), "warn"));
        }
        // Closed, or started again for something else, in the meantime
        if (!isCurrent()) return;
        const thinking = opts?.thinking ?? ((fresh && s.defaultThinking) || undefined);
        const files = teamFiles(team, { nested: boot.nested, thinking });
        if (s.preset === opts?.refusedPreset) boot.sparedPreset = s.preset;
        else boot.preset = s.preset;
        const detect = await ompStartSession({
          instanceId: tabId,
          cwd,
          ompPath: s.ompPath || undefined,
          resume: opts?.resumePath,
          model: opts?.model ?? ((fresh && s.defaultModel) || undefined),
          smol: s.smolModel || undefined,
          slow: s.slowModel || undefined,
          plan: s.planModel || undefined,
          preset: boot.preset || undefined,
          thinking,
          noLsp: s.noLsp,
          noPty: s.noPty,
          offline: s.offline,
          profile: s.profile || undefined,
          // omp's own default runs every tool unasked. It asks for each one here, and the
          // tab's permission mode decides which requests reach the user.
          approvalMode: "always-ask",
          importFrom: opts?.importFrom,
          extraEnv: parseExtraEnv(s.extraEnvText),
          addDirs: opts?.extraDirs,
          maxCost: s.maxCost || undefined,
          configOverlay: sessionOverlay({
            team,
            models: opts?.extraModels,
            maxAgents: s.maxAgents,
            nested: s.nestedAgents,
            memory,
          }),
          agents: files.agents,
          teamBrief: files.brief,
        });
        if (!boots.current.has(tabId)) {
          await ompStopSession(tabId);
          return;
        }
        setOmpDetectInfo(detect);
        await refreshGitForTab(tabId, cwd);
      } catch (err) {
        if (!isCurrent()) return;
        const msg = err instanceof Error ? err.message : String(err);
        updateTab(tabId, (t) => ({
          ...t,
          connectionStatus: "error",
          connectionError: msg,
        }));
        void refreshGitForTab(tabId, cwd);
      }
    },
    [addNotice, localAgents, refreshGitForTab, rejectPendingRpc, updateTab]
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
        if (ev.command !== "get_messages_page" && !["message_update", "subagent_progress", "subagent_event"].includes(type)) {
          appendLog(tabId, "in", type || "event", JSON.stringify(ev).slice(0, 2000));
        }

        if (type === "ready") {
          const boot = boots.current.get(tabId);
          const saved = boot?.opts.preferences;
          const ready = (mode: PermissionMode) => {
            if (boots.current.get(tabId) !== boot) return;
            updateTab(tabId, (t) => ({
              ...t, permissionMode: mode, connectionStatus: "ready", connectionError: null,
            }));
            if (mode === "plan") void setOmpPlanMode(tabId, true);
            void requestSyncState(tabId).then((file) => restorePastAgents(tabId, file));
            void refreshModels(tabId, true);
          };
          // Without it omp refuses to send anything over 1 MiB, such as a long agent's chat
          const versions = ev.supportedProtocolVersions;
          if (Array.isArray(versions) && versions.includes(2)) {
            requestRpc(tabId, { type: "negotiate_protocol", protocolVersion: 2 }).catch(() => {});
          }
          // Deltas are all the chat reads; full snapshots resend the whole message each token
          requestRpc(tabId, {
            type: "set_event_filter",
            events: null,
            messageUpdates: "delta",
          }).catch(() => {});
          // Older versions of omp have no subagent events: the Agents view then stays empty
          subscribeToAgents(tabId).catch(() => {});
          registerTools(tabId);
          if (saved && boot?.opts.resumePath) {
            // Keep Ask until the engine confirms the exact saved conversation.
            const current = () => boots.current.get(tabId) === boot &&
              tabsRef.current.some(t => t.id === tabId && t.connectionStatus !== "error");
            let mode: PermissionMode = "ask";
            void applySelections(saved, boot.opts.resumePath, req => requestRpc(tabId, req),
              current, () => { mode = saved.permissionMode; })
              .catch(err => {
                if (!current()) return;
                boot.keepSelections = saved;
                addNotice(tabId, "Could not restore session settings: " + errorText(err), "warn");
              })
              .finally(() => { if (current()) ready(mode); });
          } else {
            ready(tabSnapshot.permissionMode);
          }
          if (boot) boot.opts = { ...boot.opts, importFrom: undefined };
          loadHistory(tabId)
            .then((hydrated) => {
              if (boots.current.get(tabId) !== boot) return;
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
            .catch(err => {
              if (boots.current.get(tabId) === boot && !(err instanceof HistoryBusy)) {
                addNotice(tabId, "Could not load history: " + errorText(err), "error");
              }
            })
            .finally(() => {
              if (!boot?.sparedPreset) return;
              addNotice(
                tabId,
                `${PRESET_NOTICE}"${boot.sparedPreset}", so this session started without it. Correct or clear it in Settings → Accounts & Models.`,
                "warn"
              );
            });
          return;
        }

        if (type === "subagent_lifecycle" || type === "subagent_progress") {
          const payload = (ev.payload ?? {}) as Record<string, unknown>;
          const apply = type === "subagent_lifecycle" ? applyLifecycle : applyProgress;
          updateTab(tabId, (t) => ({ ...t, subagents: apply(t.subagents, payload) }));
          return;
        }

        // Sent for all agents, but only while the chat of one is open
        if (type === "subagent_event") {
          const { id, event } = (ev.payload ?? {}) as {
            id?: string;
            event?: { type?: string; message?: Record<string, unknown> };
          };
          if (!id || !event || tabSnapshot.liveAgent?.id !== id) return;
          const { message } = event;
          const writes = event.type === "message_start" || event.type === "message_update";
          if (writes && message?.role !== "assistant") return;
          if (!writes && !["message_end", "turn_end", "agent_end"].includes(event.type ?? "")) return;
          updateTab(tabId, (t) => ({
            ...t,
            liveAgent:
              t.liveAgent?.id === id
                ? {
                    id,
                    message: writes ? (message ?? null) : t.liveAgent.message,
                    version: t.liveAgent.version + (writes ? 0 : 1),
                  }
                : t.liveAgent,
          }));
          return;
        }

        if (type === "host_tool_call") {
          void onToolCall(tabId, ev);
          return;
        }
        if (type === "host_tool_cancel") {
          cancelCall(ev.targetId);
          return;
        }

        // Agents that report back, and messages between them
        if (type === "irc_message") {
          const { from, message } = ((ev.message as Record<string, unknown> | undefined)?.details ??
            {}) as Record<string, unknown>;
          if (typeof from === "string" && typeof message === "string" && message.trim()) {
            addNotice(tabId, `${from}: ${message.trim()}`, "info");
          }
          return;
        }

        // omp's own warnings and refusals, such as a spending limit that was reached
        if (type === "notice") {
          const text = typeof ev.message === "string" ? ev.message : "";
          if (text && (ev.level === "warning" || ev.level === "error")) {
            addNotice(tabId, text, ev.level === "error" ? "error" : "warn");
          }
          return;
        }

        // A prompt omp refused never starts a run, so no agent_end follows
        if (type === "prompt_result") {
          if (ev.status === "aborted") {
            // Dropped before its run began, so nothing else says that it is over
            if (ev.sessionSettled === true) updateTab(tabId, (t) => ({ ...t, awaitingAgents: false }));
            scheduleSync(tabId);
          }
          if (ev.status !== "error") return;
          const message = (ev.error as { message?: string } | undefined)?.message;
          updateTab(tabId, (t) => ({
            ...t,
            ompState: { ...t.ompState, isStreaming: false },
            entries:
              message && t.entries[t.entries.length - 1]?.kind === "user"
                ? [...t.entries, notice(message, "error")]
                : finishStreamingEntries(t.entries),
          }));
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
            availableCommands: (ev.commands as SlashCommand[]).map((c) => ({
              ...c,
              description: inSangi(c.description ?? ""),
            })),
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
            localAgents.dropTab(tabId);
            updateTab(tabId, (t) => ({
              ...t,
              entries: [],
              pendingUiRequests: [],
              todoPhases: [],
              queuedPrompts: [],
              // An agent of the session that ended may still have reported in the meantime
              subagents: [],
              awaitingAgents: false,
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
            awaitingAgents: false,
            ompState: { ...t.ompState, isStreaming: true },
          }));
          return;
        }

        if (type === "session_settled") {
          updateTab(tabId, (t) =>
            t.awaitingAgents || t.ompState.isStreaming
              ? {
                  ...t,
                  awaitingAgents: false,
                  ompState: { ...t.ompState, isStreaming: false },
                  unread: tabId !== activeTabIdRef.current || mainViewRef.current !== "chat",
                }
              : t
          );
          return;
        }

        if (type === "message_start") {
          const msg = ev.message as Record<string, unknown> | undefined;
          if (msg?.role === "user") {
            if (msg.attribution !== undefined && msg.attribution !== "user") return;
            const [read] = hydrateHistoryMessages([msg]);
            const report = read?.kind === "user" ? parseReport(read.text) : null;
            if (report) reportRead(tabId, report.agentId);
            updateTab(tabId, (t) => {
              // An agent's report can come in before what the user has just sent
              const shown =
                report
                  ? -1
                  : t.entries.findIndex((e) => e.kind === "user" && e.awaitingEcho);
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
          const { output, diff, images } = extractToolOutputAndDiff(ev.partialResult ?? ev.result);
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
                        output: output || tc.output,
                        diff: diff ?? tc.diff,
                        images: images ?? tc.images,
                      }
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
          const { output, diff, images } = extractToolOutputAndDiff(ev.result);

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
                        images: images ?? tc.images,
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

        // omp goes on by itself: it tries again, compacts first, or reminds the model of its list
        if (type === "agent_end" && ev.isTerminal === false && ev.awaitingAsyncWork !== true) {
          updateTab(tabId, (t) => ({ ...t, entries: finishStreamingEntries(t.entries) }));
          return;
        }

        if (type === "agent_end") {
          const deferred = boots.current.get(tabId)?.historyDeferred;
          if (deferred) recoverHistory(tabId, deferred);
          // The lead ends its turn while its agents work, and goes on once they report back
          const awaitingAgents = ev.awaitingAsyncWork === true;
          updateTab(tabId, (t) => ({
            ...t,
            awaitingAgents,
            unread:
              !awaitingAgents &&
              (tabId !== activeTabIdRef.current || mainViewRef.current !== "chat"),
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
          const { cwd, projectRoot, memory } = tabSnapshot;
          if (memory && projectRoot && projectKey(projectRoot) !== projectKey(cwd)) {
            shareProjectMemory(projectRoot, cwd, settingsRef.current.profile, true).catch((err) =>
              addNotice(tabId, errorText(err), "warn")
            );
          }
          return;
        }

        if (type === "auto_compaction_start") {
          updateTab(tabId, (t) => ({ ...t, ompState: { ...t.ompState, isCompacting: true } }));
          return;
        }
        if (type === "auto_compaction_end") {
          const deferred = boots.current.get(tabId)?.historyDeferred;
          if (deferred) recoverHistory(tabId, deferred);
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
          if (method === "set_editor_text" || method === "setEditorText") {
            if (typeof ev.text === "string" && tabId === activeTabIdRef.current) {
              editDraft(tabId, ev.text);
            }
            return;
          }
          if (method === "open_url") {
            const url = String(ev.launchUrl ?? ev.url ?? "");
            if (url) addNotice(tabId, `Sangi asks you to open ${url}`, "info");
            return;
          }

          const autoValue = autoApprovalValue(
            tabSnapshot.permissionMode,
            ev,
            tabSnapshot.cwd,
            asksItself
          );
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
            defaultValue: [ev.defaultValue, ev.prefill].find((v) => typeof v === "string") as
              | string
              | undefined,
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
        const line = { text: stderrEnv.line, at: Date.now() };
        printed.current.set(tabId, [...(printed.current.get(tabId) ?? []), line].slice(-50));
      },
      (exitEnv) => {
        if (!mounted) return;
        const tabId = exitEnv.instanceId;
        appendLog(tabId, "stderr", `exit (${exitEnv.code ?? "?"})`, exitEnv.reason);
        const why = lastWords(printed.current.get(tabId) ?? [], Date.now());
        const boot = boots.current.get(tabId);
        const cwd = tabsRef.current.find((t) => t.id === tabId)?.cwd;
        if (boot?.preset && cwd && refusesPreset(why)) {
          void bootTabOmp(tabId, cwd, { ...boot.opts, refusedPreset: boot.preset });
          return;
        }
        rejectPendingRpc(tabId, "The session ended");
        localAgents.dropTab(tabId);
        // Only sent when omp ended by itself: a session the app stops is not reported
        const code = exitEnv.code === null || exitEnv.code === undefined ? "" : ` (code ${exitEnv.code})`;
        updateTab(tabId, (t) => ({
          ...disconnected(t),
          connectionStatus: "error",
          connectionError: why
            ? `Sangi stopped by itself${code}: ${why}`
            : (t.connectionError ?? `Sangi stopped by itself${code}.`),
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
    bootTabOmp,
    loadHistory,
    recoverHistory,
    localAgents,
    onToolCall,
    refreshGitForTab,
    refreshModels,
    refreshSessions,
    registerTools,
    rejectPendingRpc,
    requestRpc,
    requestSyncState,
    scheduleSync,
    sendRawRpc,
    setOmpPlanMode,
    updateTab,
  ]);

  useEffect(() => {
    const resync = (event: Event) => {
      const affected = (event as CustomEvent<string[] | undefined>).detail;
      for (const tab of tabsRef.current) {
        if (affected && !affected.includes(tab.id)) continue;
        if (!boots.current.has(tab.id)) continue;
        void requestSyncState(tab.id);
        recoverHistory(tab.id);
      }
    };
    const unavailable = (event: Event) => {
      const error = (event as CustomEvent<string>).detail;
      setTabs(prev => prev.map(t => ({...t, connectionStatus: "error", connectionError: error})));
    };
    window.addEventListener("sangi-resync", resync);
    window.addEventListener("sangi-host-error", unavailable);
    return () => {
      window.removeEventListener("sangi-resync", resync);
      window.removeEventListener("sangi-host-error", unavailable);
    };
  }, [recoverHistory, requestSyncState]);

  // Bootstrap initial tab + omp detect
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const detected = await ompDetect(settingsRef.current.ompPath || undefined);
      if (cancelled) return;
      setOmpDetectInfo(detected);

      if (restored || attachment?.running.length) {
        await eventsReadyRef.current;
        if (cancelled) return;
        const running = new Map(attachment?.running);
        for (const tab of tabsRef.current) {
          if (!running.has(tab.id)) {
            updateTab(tab.id, t => ({ ...disconnected(t), connectionError: "Session ended while away." }));
            continue;
          }
          boots.current.set(tab.id, { opts: {}, nested: settingsRef.current.nestedAgents, started: true });
          // Left between the engine's start and its answers, a tab would go on waiting for them
          void requestSyncState(tab.id).then(() => updateTab(tab.id, t =>
            t.connectionStatus === "connecting" ? { ...t, connectionStatus: "ready" } : t));
          void subscribeToAgents(tab.id).catch(() => {});
          void refreshGitForTab(tab.id, tab.cwd);
          if (!restored) {
            recoverHistory(tab.id);
            void refreshModels(tab.id, true);
          } else if (needsImages(tab.entries)) {
            recoverHistory(tab.id, "images");
          } else if (!tab.entries.length) {
            void loadHistory(tab.id).then(entries => updateTab(tab.id, t =>
              t.entries.length ? t : { ...t, entries })).catch(() => {});
          }
        }
        void refreshSessions();
        return;
      }
      const { id: firstId, cwd } = tabsRef.current[0];
      // At the very first start the user is asked for a folder, which starts the session
      if (!cwd || boots.current.has(firstId)) {
        await refreshSessions();
        return;
      }
      setWorkspaces((prev) => {
        const next = prev.includes(cwd) ? prev : [cwd, ...prev];
        localStorage.setItem(STORAGE_WORKSPACES, JSON.stringify(next));
        return next;
      });

      await refreshSessions();
      if (!cancelled && detected.found) {
        await bootTabOmp(tabsRef.current[0].id, cwd);
      } else if (!cancelled) {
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

  const removeWorkspace = useCallback((path: string) => {
    setWorkspaces((prev) => {
      const next = prev.filter((w) => w !== path);
      localStorage.setItem(STORAGE_WORKSPACES, JSON.stringify(next));
      return next;
    });
  }, []);

  const updateProject = useCallback((path: string, patch: ProjectSettings) => {
    const next = patchProject(projectsRef.current, path, patch);
    projectsRef.current = next;
    setProjects(next);
    localStorage.setItem(STORAGE_PROJECTS, JSON.stringify(next));
  }, []);

  const setWorktreeBase = useCallback(
    (worktreeBase: string | undefined) =>
      updateTab(activeTabIdRef.current, (t) => ({ ...t, worktreeBase })),
    [updateTab]
  );

  const switchTab = useCallback(
    (tabId: string) => {
      if (openAgentRef.current) showAgent(openAgentRef.current.tabId, null);
      setActiveTabId(tabId);
      setMainView("chat");
      const found = tabsRef.current.find((t) => t.id === tabId);
      if (found?.cwd) {
        localStorage.setItem(STORAGE_ACTIVE_WORKSPACE, found.cwd);
      }
    },
    [showAgent]
  );

  const openBoard = useCallback((review: string | null = null) => {
    setReviewing(review);
    setMainView("board");
  }, [setMainView]);

  const openFlow = useCallback((tabId?: string | null) => {
    const open = tabsRef.current;
    const active = open.find((t) => t.id === activeTabIdRef.current);
    const has = (t?: SessionTab) => Boolean(t && (t.flow || t.subagents.length > 0));
    const fits = () => {
      // From a chat its own flow is meant, from the board the one that was shown before
      if (mainViewRef.current === "chat" && has(active)) return active!.id;
      if (flowTabRef.current !== undefined) return flowTabRef.current;
      return (has(active) ? active : open.find((t) => t.subagents.some(isRunning)))?.id ?? null;
    };
    setFlowTab(tabId === undefined ? fits() : tabId);
    setMainView("flow");
  }, [setMainView]);

  const beforeNew = useRef<MainView | null>(null);
  const openNew = useCallback((open = true) => {
    if (open && mainViewRef.current !== "new") beforeNew.current = mainViewRef.current;
    setMainView(open ? "new" : beforeNew.current ?? lastOrchestrator.current);
  }, [setMainView]);

  const detachPlanner = useCallback((project: string) => {
    const key = projectKey(project);
    setTabs((prev) => prev.map((t) => (t.planFor === key ? { ...t, planFor: undefined } : t)));
  }, []);

  const toggleOrchestrator = useCallback(() => {
    if (mainViewRef.current !== "chat") setMainView("chat");
    else if (lastOrchestrator.current === "flow" && flowTabRef.current === undefined) openFlow();
    else setMainView(lastOrchestrator.current);
  }, [openFlow, setMainView]);

  /** What it takes to open the sessions again that a tab held before its present one. */
  const past = useRef(new Map<string, SavedSessionSummary>());
  React.useLayoutEffect(() => {
    const { sessionFile, sessionId } = activeTab.ompState;
    if (!sessionFile || past.current.get(sessionOf(activeTab))?.title === activeTab.title) return;
    if (!activeTab.entries.some(isSentToModel)) return;
    past.current.set(sessionOf(activeTab), {
      id: sessionId ?? "",
      path: sessionFile,
      title: activeTab.title,
      cwd: activeTab.cwd,
      updatedAt: 0,
      messageCount: 0,
      model: null,
    });
  });
  const canReopen = (session: string) => {
    const saved = past.current.get(session);
    return !!saved && !deletedSessions.current.has(projectKey(saved.path));
  };
  const placeExists = (p: Place) => {
    if (p.view === "chat") {
      const tab = tabsRef.current.find((t) => t.id === p.tab);
      if (!tab) return false;
      if (sessionOf(tab) !== p.session) return !p.agent && canReopen(p.session);
      return !p.agent || tab.subagents.some((a) => a.id === p.agent);
    }
    if (p.view === "new") return true;
    if (p.view === "board") return !p.review || !!tabsRef.current.find((t) => t.id === p.review)?.review;
    return !p.shown || tabsRef.current.some((t) => t.id === p.shown);
  };
  /** What is on screen, also when what was asked for is gone. */
  const place = ((): Place => {
    const { tabId, agentId } = openAgent ?? {};
    const wanted: Place =
      mainView === "chat"
        ? {
            view: "chat",
            tab: activeTab.id,
            session: sessionOf(activeTab),
            agent: tabId === activeTab.id ? agentId : undefined,
          }
        : mainView === "board"
          ? { view: "board", review: reviewing ?? undefined }
          : mainView === "new"
            ? { view: "new" }
            : { view: "flow", shown: flowTab ?? undefined };
    if (placeExists(wanted)) return wanted;
    return wanted.view === "chat" ? { ...wanted, agent: undefined } : { view: wanted.view };
  })();
  const [trail, setTrail] = useState<Trail>(() => ({ places: [place], at: 0 }));
  const openTabs = tabs.map((t) => `${t.id} ${sessionOf(t)}`).join("\n");
  /** Going back opens a session again, which then has a name of its own. */
  const reopening = useRef(false);
  // Read from the screen rather than told by whoever changes it, so no way to move is missed
  useEffect(() => {
    const record = reopening.current ? arrive : visit;
    reopening.current = false;
    setTrail((cur) => {
      const open = new Map(openTabs.split("\n").map((t) => t.split(" ") as [string, string]));
      const known = (p: Place) => {
        if (p.view === "chat") {
          return open.has(p.tab) && (open.get(p.tab) === p.session || canReopen(p.session));
        }
        const id = p.view === "board" ? p.review : p.view === "flow" ? p.shown : undefined;
        return !id || open.has(id);
      };
      const next = record(cur, place);
      return withoutGone(next, known);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(place), openTabs]);

  const back = nextPlace(trail, -1, placeExists);
  const forward = nextPlace(trail, 1, placeExists);
  const resumeSaved = useRef<AppContextValue["resumeSavedSession"]>(async () => {});
  const travel = useRef((_step: -1 | 1) => {});
  travel.current = (step) => {
    const at = step < 0 ? back : forward;
    if (at < 0) return;
    const to = trail.places[at];
    setTrail({ ...trail, at });
    if (to.view === "board") openBoard(to.review);
    else if (to.view === "new") openNew();
    else if (to.view === "flow") openFlow(to.shown ?? null);
    else if (to.agent) showAgent(to.tab, to.agent);
    else if (tabsRef.current.some((t) => t.id === to.tab && sessionOf(t) === to.session)) switchTab(to.tab);
    else {
      // In the tab that held it, or in one of its own while that one has work to do
      activeTabIdRef.current = to.tab;
      setActiveTabId(to.tab);
      reopening.current = true;
      void resumeSaved.current(past.current.get(to.session)!);
    }
  };
  const go = useCallback((step: -1 | 1) => travel.current(step), []);

  const openNewTab = useCallback(
    async (
      cwdOverride?: string,
      opts?: {
        title?: string;
        preferences?: SessionPreferences;
        resumePath?: string;
        isWorktree?: boolean;
        importFrom?: "claude" | "codex" | "agy";
        extraDirs?: string[];
      }
    ) => {
      const targetCwd =
        cwdOverride || tabsRef.current.find((t) => t.id === activeTabIdRef.current)?.cwd;
      // No folder has been chosen yet
      if (!targetCwd) return;
      registerWorkspace(targetCwd);
      const newTab = createEmptyTab(
        targetCwd,
        opts?.title || "New session",
        Boolean(opts?.isWorktree),
        settingsRef.current.defaultPermissionMode
      );
      if (openAgentRef.current) showAgent(openAgentRef.current.tabId, null);
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(newTab.id);
      setMainView("chat");
      await bootTabOmp(newTab.id, targetCwd, {
        resumePath: opts?.resumePath,
        preferences: opts?.preferences,
        importFrom: opts?.importFrom,
        extraDirs: opts?.extraDirs,
      });
    },
    [bootTabOmp, registerWorkspace, showAgent]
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
              // Its worktree may be deleted next
              open[idx].review?.mainPath ?? open[idx].cwd,
              "New session",
              false,
              settingsRef.current.defaultPermissionMode
            )
          : null;

      rejectPendingRpc(tabId, "The tab was closed");
      localAgents.dropTab(tabId);
      closePagesOf(tabId);
      closedTabs.current.add(tabId);
      boots.current.delete(tabId);
      if (openAgentRef.current?.tabId === tabId) {
        openAgentRef.current = null;
        setOpenAgent(null);
      }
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
      printed.current.delete(tabId);
      firstPrompts.current.delete(tabId);
      planSwitches.current.delete(tabId);
      modeBeforePlan.current.delete(tabId);
      if (replacement) await bootTabOmp(replacement.id, replacement.cwd);
    },
    [bootTabOmp, closePagesOf, localAgents, rejectPendingRpc]
  );

  const startTask = useCallback(
    async ({ prompt, models, isolated, flow, permissionMode, cwd: folder, title: name, planFor }: NewTask, origin?: SessionTab) => {
      const source = origin ?? tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      if (flow && source?.ompState.canStartAgents === false && needsTaskTool(flow, settingsRef.current.team)) {
        throw new Error(BLOCKED_FLOW);
      }
      if (!source?.cwd) throw new Error("Choose a project folder first.");
      const cwd = folder || source.cwd;
      const stamp = Date.now();
      const group = models.length > 1 ? makeId("group") : undefined;
      const title = (name ? name : flow ? flow.goal.trim() || flow.steps.map((s) => s.name.trim()).join(", ") : prompt.trim())
        .split("\n")[0]
        .slice(0, 64);
      const extraModels = flow ? flowModels(flow) : undefined;

      // One at a time: git locks the repository while it adds a worktree
      const attempts: Array<{ tab: SessionTab; model: string }> = [];
      try {
        for (const [i, model] of models.entries()) {
          const target = isolated
            ? await gitCreateWorktree(cwd, attemptBranch(title, model, stamp + i))
            : cwd;
          const mode = permissionMode ?? settingsRef.current.defaultPermissionMode;
          const tab = createEmptyTab(target, title, isolated, mode);
          attempts.push({ model, tab: { ...tab, group, flow, extraModels, planFor } });
        }
      } catch (err) {
        // None or all: what was created holds no work yet
        await Promise.allSettled(attempts.map(({ tab }) => removeWorktree(tab.cwd, true)));
        throw err;
      }
      setTabs((prev) => [
        // One chat at a time writes a plan; an earlier one goes on as any other
        ...prev.map((t) => (planFor && t.planFor === planFor ? { ...t, planFor: undefined } : t)),
        ...attempts.map(({ tab }) => tab),
      ]);
      for (const { tab, model } of attempts) {
        void bootTabOmp(tab.id, tab.cwd, {
          model: model || undefined,
          extraModels,
          firstPrompt: { text: prompt },
        });
      }
      return attempts.map(({ tab }) => tab.id);
    },
    [bootTabOmp]
  );

  const setTabFlow = useCallback(
    (tabId: string, flow: FlowPlan) => updateTab(tabId, (t) => ({ ...t, flow })),
    [updateTab]
  );

  const mergeSession = useCallback(
    async (tabId: string) => {
      const tab = tabsRef.current.find((t) => t.id === tabId);
      if (!tab) throw new Error("This session is closed");
      const result = await mergeWorktree(tab.cwd, tab.title);
      await Promise.all(tabsRef.current.map((t) => refreshGitForTab(t.id)));
      if (result.merged) updateTab(tabId, (t) => ({ ...t, merged: true }));
      return result;
    },
    [refreshGitForTab, updateTab]
  );

  const removeSessionWorktree = useCallback(
    async (tabId: string, force: boolean) => {
      const tab = tabsRef.current.find((t) => t.id === tabId);
      if (!tab) return;
      // omp works in the folder, which Windows will not delete while it runs
      const mine = tabsRef.current.filter((t) => samePath(t.cwd, tab.cwd));
      try {
        await Promise.all(mine.map((t) => ompStopSession(t.id)));
        // So do the shells of its terminals, and an open drawer would start the next one
        if (tab.review) setLeaving({ from: tab.cwd, to: tab.review.mainPath });
        await closeTerminalsIn(tab.cwd);
        await removeWorktree(tab.cwd, force);
      } catch (err) {
        for (const { id } of mine) {
          rejectPendingRpc(id, "The session was stopped");
          updateTab(id, disconnected);
        }
        setLeaving(null);
        throw err;
      }
      removeWorkspace(tab.cwd);
      if (tab.review && localStorage.getItem(STORAGE_ACTIVE_WORKSPACE) === tab.cwd) {
        localStorage.setItem(STORAGE_ACTIVE_WORKSPACE, tab.review.mainPath);
      }
      try {
        for (const { id } of mine) await closeTab(id);
      } finally {
        setLeaving(null);
      }
    },
    [closeTab, closeTerminalsIn, rejectPendingRpc, removeWorkspace, updateTab]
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
      if (mode === "yolo") allowSites(tabId);
      if (cur.connectionStatus !== "ready") return;
      for (const [id, value] of answers) {
        if (localAgents.answer(id, value === "Approve")) continue;
        void sendRawRpc(tabId, { type: "extension_ui_response", id, value });
      }
      if ((mode === "plan") !== (cur.permissionMode === "plan")) {
        void setOmpPlanMode(tabId, mode === "plan");
      }
    },
    [allowSites, localAgents, sendRawRpc, setOmpPlanMode, updateTab]
  );

  const cyclePermissionMode = useCallback(() => {
    const order: PermissionMode[] = ["ask", "plan", "auto_edits", "yolo"];
    const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current)?.permissionMode ?? "ask";
    const next = order[(order.indexOf(cur) + 1) % order.length];
    setPermissionMode(next);
  }, [setPermissionMode]);

  /** What both a shortcut and the menu bar of a Mac do. Filled once all of it exists. */
  const commands = useRef<Record<string, () => void>>({});
  useEffect(() => {
    if (!isMacPlatform()) return;
    const listening = subscribeMenu((item) => {
      // The profile dialog lies above anything these would open
      if (!document.querySelector("dialog[open]")) commands.current[item]?.();
    });
    return () => void listening.then((unlisten) => unlisten());
  }, []);

  // Global keyboard shortcuts (Claude Code + Antigravity + Vercel)
  useEffect(() => {
    const mac = isMacPlatform();
    const isComposer = (target: EventTarget | null) =>
      (target as HTMLElement | null)?.dataset?.composer !== undefined;
    const isOtherField = (target: EventTarget | null) =>
      /^(TEXTAREA|INPUT|SELECT)$/.test((target as HTMLElement | null)?.tagName ?? "") &&
      !isComposer(target);
    const agentShown = () => {
      const { tabId, agentId } = openAgentRef.current ?? {};
      return (
        tabId === activeTabIdRef.current &&
        !!tabsRef.current.find((t) => t.id === tabId)?.subagents.some((a) => a.id === agentId)
      );
    };
    const inLeadChat = (target: EventTarget | null) =>
      mainViewRef.current === "chat" &&
      !agentShown() &&
      (isComposer(target) || target === document.body);
    /** In the browser these are about pages, as in any other. */
    const pageKey = async (key: string) => {
      const tabId = activeTabIdRef.current;
      const shownPage = browserRef.current.shown[tabId];
      if (key === "w") {
        if (!shownPage) return setBrowserOpen(false);
        await browserRef.current.closePage(shownPage);
        const next = browserRef.current.shown[tabId];
        if (next) return browserRef.current.step(next, "focus");
      } else if (key === "t") browserRef.current.showPage(tabId, "");
      requestAnimationFrame(() =>
        document.querySelector<HTMLInputElement>("[data-address-bar]")?.focus()
      );
    };
    const isPageKey = (key: string, shiftKey: boolean) => !shiftKey && /^[wtl]$/.test(key);
    const inBrowser = (target: EventTarget | null) =>
      holds(document.querySelector<HTMLElement>('section[aria-label="Browser"]'), target as Node);
    const goBackOr = (step: -1 | 1, target: EventTarget | null) => {
      const shownPage = browserRef.current.shown[activeTabIdRef.current];
      if (inBrowser(target)) {
        if (shownPage) void browserRef.current.step(shownPage, step < 0 ? "back" : "forward").catch(() => {});
      } else if (!document.querySelector('dialog[open], [aria-modal="true"]')) go(step);
    };
    // The side buttons of a mouse
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      if (e.type === "mouseup") goBackOr(e.button === 3 ? -1 : 1, e.target);
    };
    const handler = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isImeKey(e)) return;
      const mod = isMod(e);
      // Loading the window again would lose what is open in it
      if (e.key === "F5" || (mod && e.key.toLowerCase() === "r")) {
        e.preventDefault();
        return;
      }
      if (
        mod &&
        isPageKey(e.key.toLowerCase(), e.shiftKey) &&
        holds(document.querySelector<HTMLElement>('section[aria-label="Browser"]'), e.target as Node)
      ) {
        e.preventDefault();
        void pageKey(e.key.toLowerCase()).catch(() => {});
        return;
      }
      // Ctrl+W, Ctrl+K, Esc… belong to the shell while the terminal has focus
      if (
        !e.metaKey &&
        !isPanelShortcut(e) &&
        (e.target as HTMLElement | null)?.closest?.(".xterm")
      ) {
        return;
      }
      const step = travelKey(e, mac);
      if (step) {
        e.preventDefault();
        goBackOr(step, e.target);
      } else if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        commands.current.palette();
      } else if (mod && !mac && e.key.toLowerCase() === "m") {
        e.preventDefault();
        setSettingsSection("accounts");
        setSettingsOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === "t") {
        e.preventDefault();
        void openNewTab();
      } else if (mod && !(mac && e.shiftKey) && e.key.toLowerCase() === "w") {
        e.preventDefault();
        commands.current["close-tab"]();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        if (browserSupported.current) setBrowserOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === "b") {
        e.preventDefault();
        commands.current["toggle-sidebar"]();
      } else if (mod && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      } else if (mod && e.key.toLowerCase() === "i") {
        e.preventDefault();
        setInspectorOpen((v) => !v);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        toggleOrchestrator();
      } else if (mod && e.key === ",") {
        e.preventDefault();
        commands.current.settings();
      } else if (e.shiftKey && e.key === "Tab") {
        if (inLeadChat(e.target)) {
          e.preventDefault();
          cyclePermissionMode();
        }
      } else if (e.key === "Escape") {
        // One that nobody prevents takes a Mac window out of full screen
        if (mac) e.preventDefault();
        if (commandPaletteOpen) {
          setCommandPaletteOpen(false);
        } else if (settingsOpen) {
          setSettingsOpen(false);
        } else if (browserRef.current.picking) {
          e.preventDefault();
          browserRef.current.stopPicking();
        } else if (mainViewRef.current === "chat" && agentShown()) {
          e.preventDefault();
          showAgent(activeTabIdRef.current, null);
          leftAgent.current = Date.now();
        } else if (
          mainViewRef.current === "chat" &&
          !isOtherField(e.target) &&
          // A second press right after leaving an agent's chat is not meant for the lead
          !e.repeat &&
          Date.now() - leftAgent.current > 1000
        ) {
          const cur = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
          if (cur?.ompState.isStreaming) {
            e.preventDefault();
            void stopLead(cur.id).catch(() => {});
          }
        }
      }
    };
    window.addEventListener("keydown", handler);
    window.addEventListener("mousedown", onMouse);
    window.addEventListener("mouseup", onMouse);
    // The same shortcuts, pressed while a page of the browser has the keyboard
    onPageKey.current = async (key, shiftKey) => {
      if (key === "n") return;
      // All but the panels beside the page go on in the app, which then needs the keyboard
      if (shiftKey || !/^[bi]$/.test(key)) {
        const shownPage = browserRef.current.shown[activeTabIdRef.current] ?? "";
        await browserRef.current.step(shownPage, "leave").catch(() => {});
      }
      if (isPageKey(key, shiftKey)) return pageKey(key).catch(() => {});
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key, shiftKey, ctrlKey: !mac, metaKey: mac, cancelable: true })
      );
    };
    return () => {
      window.removeEventListener("keydown", handler);
      window.removeEventListener("mousedown", onMouse);
      window.removeEventListener("mouseup", onMouse);
    };
  }, [
    browserSupported,
    commandPaletteOpen,
    cyclePermissionMode,
    localAgents,
    onPageKey,
    openNewTab,
    sendRawRpc,
    setBrowserOpen,
    settingsOpen,
    showAgent,
    toggleOrchestrator,
  ]);

  wantsPane.current = (tabId) => {
    if (tabId !== activeTabIdRef.current || mainViewRef.current !== "chat") return false;
    setBrowserOpen(true);
    return true;
  };

  const updateSettings = useCallback((next: AppSettings) => {
    // At once, for a reconnect in the same click
    settingsRef.current = next;
    setSettings(next);
    localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(next));
  }, []);

  /** A session that would lose something if its tab went on to another one. */
  const hasWork = useCallback((tab: SessionTab) => isBusy(tab) ||
    firstPrompts.current.has(tab.id) || Boolean(tab.composerDraft?.trim() || tab.composerImages?.length), []);

  /** Agents are named after the team, so the next session's could have the same name. */
  const closeAgentOf = useCallback(
    (tabId: string) => {
      if (openAgentRef.current?.tabId === tabId) showAgent(tabId, null);
    },
    [showAgent]
  );

  const selectWorkspace = useCallback(
    async (path: string) => {
      setMainView("chat");
      const tabId = activeTabIdRef.current;
      const current = tabsRef.current.find((t) => t.id === tabId);
      // A session belongs to its workspace: one with messages stays open there. Before the first
      // folder is chosen there is no session yet, only what may have been typed.
      if (current?.cwd && (hasWork(current) || (current.cwd !== path && current.entries.some(isSentToModel)))) {
        await openNewTab(path);
        return;
      }
      registerWorkspace(path);
      closeAgentOf(tabId);
      modeBeforePlan.current.delete(tabId);
      updateTab(tabId, (t) => ({
        ...createEmptyTab(path, "New session", false, settingsRef.current.defaultPermissionMode),
        id: tabId, mcpId: makeId("session"),
        composerDraft: t.composerDraft, composerImages: t.composerImages,
      }));
      await bootTabOmp(tabId, path);
    },
    [bootTabOmp, closeAgentOf, hasWork, openNewTab, registerWorkspace, updateTab]
  );

  const setSessionDirs = useCallback(
    async (command: "/add-dir" | "/remove-dir", path: string) => {
      const tabId = activeTabIdRef.current;
      const tab = tabsRef.current.find((t) => t.id === tabId);
      if (!tab || tab.connectionStatus !== "ready") return;
      if (tab.ompState.isStreaming) {
        addNotice(tabId, "Wait for the running task before changing this session's folders.", "warn");
        return;
      }
      const others = tab.extraDirs.filter((d) => d !== path);
      const extraDirs = command === "/add-dir" ? [...others, path] : others;
      try {
        await requestRpc(tabId, { type: "prompt", message: `${command} ${path}` });
      } catch (err) {
        addNotice(tabId, `Could not change folders: ${errorText(err)}`, "error");
        return;
      }
      updateTab(tabId, (t) => ({ ...t, extraDirs }));
      const { sessionId } = tab.ompState;
      if (!sessionId) return;
      const { [sessionId]: _, ...saved } = readSessionDirs();
      if (extraDirs.length > 0) saved[sessionId] = extraDirs;
      localStorage.setItem(STORAGE_SESSION_DIRS, JSON.stringify(saved));
    },
    [addNotice, requestRpc, updateTab]
  );

  const addSessionDir = useCallback(async () => {
    const picked = await pickWorkspaceFolder();
    if (picked) await setSessionDirs("/add-dir", picked);
  }, [setSessionDirs]);

  const removeSessionDir = useCallback(
    (path: string) => setSessionDirs("/remove-dir", path),
    [setSessionDirs]
  );

  const addWorkspaceViaDialog = useCallback(async () => {
    const picked = await pickWorkspaceFolder();
    if (picked) {
      await selectWorkspace(picked);
    }
  }, [selectWorkspace]);

  const togglePinSession = useCallback((path: string) => {
    setPinnedSessions((prev) => {
      const next = prev.includes(path) ? prev.filter((p) => p !== path) : [path, ...prev];
      localStorage.setItem(STORAGE_PINNED, JSON.stringify(next));
      return next;
    });
  }, []);

  const deleteSession = useCallback(
    async (path: string) => {
      // Even then the session itself can be gone, and only some of its files left
      try {
        await deleteSavedSession(path);
        deletedSessions.current.add(projectKey(path));
        forgetPreferences(path, localStorage);
      } catch (err) {
        addNotice(activeTabIdRef.current, errorText(err), "error");
      }
      setPinnedSessions((prev) => {
        const next = prev.filter((p) => p !== path);
        localStorage.setItem(STORAGE_PINNED, JSON.stringify(next));
        return next;
      });
      await refreshSessions();
    },
    [addNotice, refreshSessions]
  );

  const startFreshSession = useCallback(
    async (cwdOverride?: string) => {
      setMainView("chat");
      const tabId = activeTabIdRef.current;
      const cur = tabsRef.current.find((t) => t.id === tabId);
      const targetCwd = cwdOverride ?? cur?.cwd ?? ".";
      if (cur && hasWork(cur)) {
        await openNewTab(targetCwd);
        return;
      }
      closeAgentOf(tabId);
      modeBeforePlan.current.delete(tabId);
      updateTab(tabId, () => ({
        ...createEmptyTab(targetCwd, "New session", false, settingsRef.current.defaultPermissionMode),
        id: tabId, mcpId: makeId("session"),
      }));
      await bootTabOmp(tabId, targetCwd);
    },
    [bootTabOmp, closeAgentOf, hasWork, openNewTab, updateTab]
  );

  /** Behind a dialog the tab, and what its session is doing, cannot be seen. */
  const behindDialog = () => Boolean(document.querySelector('dialog[open], [aria-modal="true"]'));
  commands.current = {
    settings: () => setSettingsOpen((v) => !v),
    palette: () => setCommandPaletteOpen((v) => !v),
    "toggle-sidebar": () => setSidebarOpen((v) => !v),
    "new-session": () => {
      if (!behindDialog()) void startFreshSession();
    },
    "open-project": () => void addWorkspaceViaDialog(),
    "close-tab": () => {
      if (behindDialog()) return;
      // On the board and in the flow no tab is on screen, so none may close
      if (mainView === "board" && place.view === "board" && place.review) openBoard();
      else if (mainView === "new") openNew(false);
      else if (mainView !== "chat") setMainView("chat");
      else void closeTab(activeTabIdRef.current);
    },
  };

  const resumeSavedSession = useCallback(
    async (session: SavedSessionSummary, inNewTab = false) => {
      setMainView("chat");
      const tabId = activeTabIdRef.current;
      // Two omps on one session would overwrite each other
      const open = tabsRef.current.find(
        (t) => t.ompState.sessionFile && samePath(t.ompState.sessionFile, session.path)
      );
      if (open && (open.id !== tabId || open.connectionStatus !== "error")) {
        switchTab(open.id);
        return;
      }
      const current = tabsRef.current.find((t) => t.id === tabId);
      const targetCwd = session.cwd || activeTab.cwd || ".";
      const extraDirs = readSessionDirs()[session.id];
      const preferences = session.cwd
        ? savedPreferences(session.path, session.id, session.cwd, localStorage)
        : undefined;
      registerWorkspace(targetCwd);
      if (inNewTab || (current && hasWork(current))) {
        await openNewTab(targetCwd, {
          title: session.title,
          resumePath: session.path,
          preferences,
          extraDirs,
        });
        return;
      }
      closeAgentOf(tabId);
      modeBeforePlan.current.delete(tabId);
      updateTab(tabId, () => ({
        ...createEmptyTab(targetCwd, session.title, false, settingsRef.current.defaultPermissionMode),
        id: tabId, mcpId: makeId("session"),
      }));
      await bootTabOmp(tabId, targetCwd, { resumePath: session.path, preferences, extraDirs });
    },
    [
      activeTab.cwd,
      bootTabOmp,
      closeAgentOf,
      hasWork,
      openNewTab,
      registerWorkspace,
      switchTab,
      updateTab,
    ]
  );
  resumeSaved.current = resumeSavedSession;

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
      const boot = boots.current.get(tabId);
      if (boot && !boot.started) {
        // It never got to its conversation, so everything it was asked to start with still holds
        await ompStopSession(tabId);
        await bootTabOmp(tabId, cur.cwd, {
          ...boot.opts,
          model: opts?.model ?? boot.opts.model,
          // It may be right by now
          refusedPreset: undefined,
        });
        return;
      }
      // Pick the conversation up where it was; one with no messages has no file to resume
      const { sessionFile, model, configuredThinkingLevel } = cur.ompState;
      const resumePath =
        sessionFile && cur.entries.some(isSentToModel) ? sessionFile : undefined;
      await ompStopSession(tabId);
      await bootTabOmp(tabId, cur.cwd, {
        resumePath,
        model: opts?.model ?? (model ? modelSelector(model) : undefined),
        thinking: opts?.model ? undefined : configuredThinkingLevel,
        extraDirs: cur.extraDirs,
        extraModels: cur.extraModels,
      });
    },
    [bootTabOmp]
  );

  const reconnectOmp = useCallback(
    async (opts?: { model?: string; tabId?: string }) => {
      const tabId = opts?.tabId ?? activeTabIdRef.current;
      setOmpDetectInfo(await ompDetect(settingsRef.current.ompPath || undefined));
      await restartTab(tabId, opts);
    },
    [restartTab]
  );

  const restartIdleSessions = useCallback(async () => {
    setOmpDetectInfo(await ompDetect(settingsRef.current.ompPath || undefined));
    const open = tabsRef.current.filter((t) => t.connectionStatus === "ready");
    // What kept a session from starting may be gone now
    const failed = tabsRef.current.filter((t) => t.connectionStatus === "error");
    await Promise.all([...failed, ...open.filter((t) => !isBusy(t))].map((t) => restartTab(t.id)));
    return open.filter(isBusy).length;
  }, [restartTab]);

  const sendPromptTo = useCallback(
    async (
      tabId: string,
      message: string,
      mode: "prompt" | "steer" | "follow_up" = "prompt",
      images?: ImageAttachment[]
    ) => {
      const typed = message.trim();
      if (!typed && (!images || images.length === 0)) return false;
      const cur = tabsRef.current.find((t) => t.id === tabId);
      if (!cur || cur.connectionStatus !== "ready") return false;
      const trimmed =
        cur.planFor && typed && !/^[!/]/.test(typed)
          ? withPlan(cur, typed, readyMembers(settingsRef.current.team))
          : // Its instructions go with the first message, however often that is taken back
            cur.noteBack && typed && !/^[!/]/.test(typed) && !cur.entries.some(isSentToModel)
            ? typed + cur.noteBack
            : typed;
      if (cur.noteBack && trimmed !== typed) updateTab(tabId, (t) => ({ ...t, noteBack: undefined }));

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
              images: images.filter((img) => img.base64).map((img) => ({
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
          localAgents.release(tabId);
          return true;
        } catch (err) {
          addNotice(tabId, errorText(err), "error");
          return false;
        }
      }

      const isCommand = trimmed.startsWith("/");
      show({
        images: images?.filter((img) => img.base64).map((img) => ({ name: img.name, dataUrl: img.dataUrl })),
        checkpointId: makeId("cp"),
        awaitingEcho: true,
      });
      updateTab(tabId, (t) => ({
        ...t,
        title: !isCommand && t.title === "New session"
            ? splitPicked(typed).text.slice(0, 64) || t.title
            : t.title,
        ompState: { ...t.ompState, isStreaming: isCommand ? t.ompState.isStreaming : true },
      }));

      try {
        const result = await requestRpc<{ agentInvoked?: boolean } | undefined>(
          tabId,
          {
            type: "prompt",
            ...payload,
            // A report may have just reached the lead, which then takes the message in its turn
            ...(cur.awaitingAgents && !isCommand
              ? { streamingBehavior: mode === "steer" ? "steer" : "followUp" }
              : {}),
          },
          0
        );
        if (result?.agentInvoked === false) {
          // A command omp ran itself: the model never saw it, but it may have changed settings
          patchShown({ local: true, awaitingEcho: false });
          if (!isCommand) {
            updateTab(tabId, (t) => ({ ...t, ompState: { ...t.ompState, isStreaming: false } }));
          }
          scheduleSync(tabId);
        } else localAgents.release(tabId);
        return true;
      } catch (err) {
        patchShown({ local: true, awaitingEcho: false });
        updateTab(tabId, (t) => ({ ...t, ompState: { ...t.ompState, isStreaming: false } }));
        addNotice(tabId, errorText(err), "error");
        return false;
      }
    },
    [addNotice, localAgents, requestRpc, scheduleSync, sendRawRpc, updateTab]
  );

  /** Moves a session that has not started into a git worktree of its own, and starts it there. */
  const startInWorktree = useCallback(
    async (tab: SessionTab, text: string, images?: ImageAttachment[]) => {
      updateTab(tab.id, (t) => ({ ...t, connectionStatus: "connecting" }));
      // Keeps the tab from being used for another session until then
      firstPrompts.current.set(tab.id, { text, images });
      try {
        const branch = attemptBranch(text.split("\n")[0], "", Date.now());
        const cwd = await gitCreateWorktree(tab.cwd, branch, tab.worktreeBase);
        if (closedTabs.current.has(tab.id)) {
          await removeWorktree(cwd, true);
          return true;
        }
        const { model, configuredThinkingLevel } = tab.ompState;
        addNotice(tab.id, `Working in a new worktree on ${branch}`, "info");
        updateTab(tab.id, (t) => ({ ...t, worktreeBase: undefined, isWorktree: true }));
        void bootTabOmp(tab.id, cwd, {
          firstPrompt: { text, images },
          model: model ? modelSelector(model) : undefined,
          thinking: configuredThinkingLevel,
          extraDirs: tab.extraDirs,
          extraModels: tab.extraModels,
        });
        return true;
      } catch (err) {
        firstPrompts.current.delete(tab.id);
        updateTab(tab.id, (t) => ({ ...t, connectionStatus: tab.connectionStatus }));
        addNotice(tab.id, `Could not create a worktree: ${errorText(err)}`, "error");
        return false;
      }
    },
    [addNotice, bootTabOmp, updateTab]
  );

  const sendPrompt = useCallback(
    async (message: string, mode?: "prompt" | "steer" | "follow_up", images?: ImageAttachment[]) => {
      const tab = tabsRef.current.find((t) => t.id === activeTabIdRef.current);
      if (
        tab?.connectionStatus === "ready" &&
        projectsRef.current[projectKey(tab.projectRoot ?? tab.cwd)]?.worktree &&
        tab.gitStatus.isGitRepo &&
        !tab.isWorktree &&
        !/^[/!]/.test(message.trim()) &&
        !tab.entries.some(isSentToModel)
      ) {
        return startInWorktree(tab, message.trim(), images);
      }
      return sendPromptTo(activeTabIdRef.current, message, mode, images);
    },
    [sendPromptTo, startInWorktree]
  );

  useEffect(() => {
    for (const tab of tabs) {
      const prompt = firstPrompts.current.get(tab.id);
      if (prompt === undefined || tab.connectionStatus !== "ready") continue;
      firstPrompts.current.delete(tab.id);
      const boot = boots.current.get(tab.id);
      if (boot) boot.opts = { ...boot.opts, firstPrompt: undefined };
      void sendPromptTo(tab.id, prompt.text, "prompt", prompt.images);
    }
  }, [sendPromptTo, tabs]);

  const offeredModels = useMemo(
    () => agentModels(activeTab.availableModels, []),
    [activeTab.availableModels]
  );

  // Agents without an effort of their own follow the lead's
  useEffect(() => {
    for (const tab of tabs) {
      const boot = boots.current.get(tab.id);
      const effort = tab.ompState.configuredThinkingLevel;
      if (!boot || tab.connectionStatus !== "ready" || !effort || boot.effort === effort) continue;
      boot.effort = effort;
      const { agents } = teamFiles(tab.team, {
        nested: boot.nested,
        thinking: effort === "auto" ? undefined : effort,
      });
      if (agents.length > 0) {
        ompUpdateAgents(tab.id, agents).catch((err) => addNotice(tab.id, errorText(err), "warn"));
      }
    }
  }, [addNotice, tabs]);

  // Whatever session is on screen has been read
  useEffect(() => {
    if (mainView === "chat" && activeTab.unread) {
      updateTab(activeTab.id, (t) => ({ ...t, unread: false }));
    }
  }, [activeTab.id, activeTab.unread, mainView, updateTab]);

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

  const messageAgent = useCallback(
    async (tabId: string, agentId: string, message: string) => {
      const tab = tabsRef.current.find((t) => t.id === tabId);
      const agent = tab?.subagents.find((a) => a.id === agentId);
      if (agent?.local) {
        throw new Error("This archived agent ran outside OMP. Start a new OMP task instead.");
      }
      if (agent && isRunning(agent)) {
        try {
          await requestRpc(tabId, { type: "steer_subagent", subagentId: agentId, message });
          return "direct" as const;
        } catch (err) {
          // It may have finished just now, which the lead can still bridge
          const now = tabsRef.current.find((t) => t.id === tabId);
          if (now?.subagents.some((a) => a.id === agentId && isRunning(a))) throw err;
        }
      }
      if (!(await sendPromptTo(tabId, relayPrompt(agentId, message), "steer"))) {
        throw new Error("The session is not connected.");
      }
      return "relayed" as const;
    },
    [requestRpc, sendPromptTo]
  );

  const stopAgent = useCallback(
    async (tabId: string, agentId: string) => {
      if (localAgents.has(tabId, agentId)) return localAgents.stop(tabId, agentId);
      const result = await requestRpc<{ cancelled?: boolean }>(tabId, {
        type: "cancel_subagent",
        subagentId: agentId,
      });
      return result?.cancelled !== false;
    },
    [localAgents, requestRpc]
  );

  const stopEverything = useCallback(
    async (tabId: string) => {
      const running = () =>
        (tabsRef.current.find((t) => t.id === tabId)?.subagents ?? []).filter(
          (a) => isRunning(a) && !localAgents.has(tabId, a.id)
        );
      // The lead hears of these with the next prompt
      const stopLocal = () => localAgents.list(tabId).forEach((a) => localAgents.stop(tabId, a.id));
      localAgents.hold(tabId);
      stopLocal();
      // The lead before omp's agents, or it would start replacements for those that stop
      const results = [await stopLead(tabId).catch((err) => err)];
      stopLocal();
      // omp cannot stop an agent it is still setting up, and one may show up only now
      for (let i = 0; i < 12; i++) {
        const own = running();
        // Stopped agents are reported a moment later
        if (own.length === 0 && i > 1) break;
        const stopped = await Promise.all(own.map((a) => stopAgent(tabId, a.id).catch((err) => err)));
        if (i === 0) results.push(...stopped);
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      if (running().length > 0) results.push(new Error("An agent is still working. Try again in a moment."));
      const failed = results.find((r) => r instanceof Error);
      if (failed) addNotice(tabId, `Could not stop everything: ${errorText(failed)}`, "error");
    },
    [addNotice, localAgents, stopAgent, stopLead]
  );

  const changeMcpPermission = useCallback(async (tab: SessionTab, mode: PermissionMode) => {
    const tabId = tab.id;
    const boot = boots.current.get(tabId);
    const check = () => {
      const current = tabsRef.current.find(t => t.id === tabId);
      const project = projectsRef.current[projectKey(tab.cwd)];
      const control = project?.mcpPermissions;
      if (project?.mcp !== "develop" || (control !== "bypass" && (control !== "standard" || mode === "yolo")) ||
          !current || current.mcpId !== tab.mcpId || current.cwd !== tab.cwd || current.extraDirs.length ||
          current.pendingUiRequests.length || current.connectionStatus !== "ready" ||
          current.permissionMode !== tab.permissionMode || boots.current.get(tabId) !== boot ||
          planSwitches.current.get(tabId)) {
        throw Error("Session or project permissions changed. Refresh the session before retrying.");
      }
    };
    check();
    if (mode === "plan" || tab.permissionMode === "plan") {
      await setOmpPlanMode(tabId, mode === "plan", true);
      check();
    }
    // Never restore an earlier Bypass when OMP exits a remotely requested plan.
    modeBeforePlan.current.delete(tabId);
    // A remote switch only affects future requests. Leave the desktop's
    // local approval and site-consent handlers out of this path.
    flushSync(() => updateTab(tabId, t => ({ ...t, permissionMode: mode })));
  }, [setOmpPlanMode, updateTab]);

  const [bridge] = useState(() => new McpWorkspace());
  React.useLayoutEffect(() => bridge.update(tabs, projects), [bridge, tabs, projects]);
  useEffect(() => watchHost("mcp-call", (ticket: number) => {
    void host<Call>("mcpClaim", { ticket }).then(async call => {
      let result;
      try {
        const value = await bridge.run(call, {
          permission: changeMcpPermission,
          diff: cwd => getGitDiff(cwd),
          stop: tab => stopEverything(tab.id),
          redirect: (tab, agent, message) => messageAgent(tab.id, agent, message),
          cancel: (tab, agent) => stopAgent(tab.id, agent),
          resume: tab => restartTab(tab.id),
          send: (tab, message, steer) => {
            // OMP may acknowledge only at the end of the turn.
            void sendPromptTo(tab.id, message, steer ? "steer" : "follow_up");
          },
          start: async (tab, flow) => {
            const [session] = await startTask({
              flow, prompt: flowPrompt(flow), models: [""], isolated: false, permissionMode: "ask",
            }, tab);
            return session;
          },
        });
        result = { Ok: value };
      } catch (err) {
        result = { Err: errorText(err) };
      }
      await host("mcpReply", { ticket, result });
    }).catch(() => { /* The client left or the ticket expired. */ });
  }), [bridge, changeMcpPermission, messageAgent, restartTab, sendPromptTo, startTask, stopAgent, stopEverything]);

  const abortTurn = useCallback(async () => {
    const tabId = activeTabIdRef.current;
    await stopLead(tabId).catch(() => {});
  }, [stopLead]);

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
        const boot = boots.current.get(tabId);
        if (boot) boot.keepSelections = undefined;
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
        const boot = boots.current.get(tabId);
        if (boot) boot.keepSelections = undefined;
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
      if (answerSite(id, String(response.value ?? ""))) return;
      if (!localAgents.answer(id, response.value === "Approve")) {
        await sendRawRpc(tabId, {
          type: "extension_ui_response",
          id,
          ...response,
        });
      }
      updateTab(tabId, (t) => ({
        ...t,
        pendingUiRequests: t.pendingUiRequests.filter((r) => r.id !== id),
      }));
      scheduleSync(tabId);
    },
    [answerSite, localAgents, scheduleSync, sendRawRpc, updateTab]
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
        if (cur.ompState.isStreaming) await stopLead(tabId);
        const { messages } = await requestRpc<{
          messages: Array<{ entryId: string; text: string }>;
        }>(tabId, { type: "get_branch_messages" });
        const entryId = findBranchEntry(sent.map((e) => e.text), index, messages);
        if (!entryId) throw new Error("Sangi no longer has this message");

        // omp continues in a new session that ends just before the message
        const result = await requestRpc<{ text?: string; cancelled?: boolean }>(tabId, {
          type: "branch",
          entryId,
        });
        if (result?.cancelled) return;
        localAgents.dropTab(tabId);
        const entries = await loadHistory(tabId);
        // omp ended the old session's agents without a word
        updateTab(tabId, (t) => ({
          ...t,
          entries,
          pendingUiRequests: [],
          subagents: [],
          awaitingAgents: false,
        }));
        // How long the run took that is no longer there
        updateTab(tabId, (t) => ({ ...t, workedFor: undefined }));
        const text = withoutNote(sent[index].text);
        const note = noteOf(sent[index].text);
        updateTab(tabId, (t) => ({
          ...t,
          lastRewind: text,
          noteBack: note || t.noteBack,
          composerDraft: joinDraft(text, t.composerDraft === t.lastRewind ? "" : t.composerDraft ?? ""),
        }));
        void requestSyncState(tabId).then((file) => restorePastAgents(tabId, file));
        void refreshSessions();
      } catch (err) {
        addNotice(tabId, `Could not rewind: ${errorText(err)}`, "error");
      }
    },
    [addNotice, loadHistory, localAgents, refreshSessions, requestRpc, scheduleSync, updateTab]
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
        const report = parseReport(e.text);
        lines.push(report ? `## ${report.agentId}\n\n${report.report}\n` : `## User\n\n${withoutNote(e.text)}\n`);
      } else if (e.kind === "assistant") {
        lines.push(`## Sangi\n`);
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
    editDraft(activeTabIdRef.current, (prev) => {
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
        sidebarMadeRoom,
        inspectorOpen,
        setInspectorOpen,
        inspectorTab,
        setInspectorTab,
        terminals,
        browser,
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
        startTask,
        setTabFlow,
        openAgent,
        showAgent,
        loadAgentTranscript,
        messageAgent,
        stopAgent,
        stopEverything,
        mergeSession,
        removeSessionWorktree,
        mainView,
        setMainView,
        reviewing,
        openBoard,
        flowTab: flowTab ?? null,
        openFlow,
        toggleOrchestrator,
        openNew,
        detachPlanner,
        travel: go,
        canGoBack: back >= 0,
        canGoForward: forward >= 0,
        workspaces,
        activeWorkspace: activeTab.cwd,
        project: projects[projectKey(activeTab.projectRoot ?? activeTab.cwd)] ?? {},
        updateProject,
        setWorktreeBase,
        selectWorkspace,
        addWorkspaceViaDialog,
        removeWorkspace,
        addSessionDir,
        removeSessionDir,
        requestRpc,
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
        agentModels: offeredModels,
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
        composerImages,
        setComposerImages,
        insertIntoComposer,
        refreshGitStatus,
        startFreshSession,
        resumeSavedSession,
        importExternalSession,
        reconnectOmp,
        restartIdleSessions,
        sendPrompt,
        sendPromptTo,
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
