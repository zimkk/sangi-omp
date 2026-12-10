import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  getDefaultWorkspaceDir,
  getGitStatus,
  listSavedSessions,
  ompDetect,
  ompSendRpc,
  ompStartSession,
  ompStopSession,
  pickWorkspaceFolder,
  subscribeOmpEvents,
} from "../lib/tauri";
import { parseExtraEnv } from "../lib/format";
import type {
  AppSettings,
  ChatEntry,
  ExtensionUiRequest,
  GitStatusResult,
  ModelInfo,
  OmpDetectResult,
  OmpSessionState,
  RpcLogEntry,
  SavedSessionSummary,
  SessionStats,
  SlashCommand,
  TodoPhase,
  ToolCallItem,
} from "../types/omp";

const STORAGE_WORKSPACES = "sangi_omj_workspaces_v1";
const STORAGE_ACTIVE_WORKSPACE = "sangi_omj_active_workspace_v1";
const STORAGE_THEME = "sangi_omj_theme_v1";
const STORAGE_SETTINGS = "sangi_omj_settings_v1";

const DEFAULT_SETTINGS: AppSettings = {
  ompPath: "",
  noLsp: false,
  profile: "",
  extraEnvText: "",
};

const INSTANCE_ID = "main-session";

function makeId(prefix = "id"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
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

function looksLikeDiff(text: string): boolean {
  return (
    text.includes("@@ ") &&
    (text.includes("\n+") || text.includes("\n-") || text.startsWith("--- ") || text.startsWith("diff --git "))
  );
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
              const tc: ToolCallItem = {
                id: tid,
                toolName: String(b.name ?? "tool"),
                args: (b.arguments ?? b.input ?? {}) as Record<string, unknown>,
                status: "success",
                output: "",
                startedAt: ts,
                finishedAt: ts,
              };
              toolCalls.push(tc);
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

export interface AppContextValue {
  theme: "dark" | "light";
  toggleTheme: () => void;
  sidebarOpen: boolean;
  setSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  inspectorOpen: boolean;
  setInspectorOpen: React.Dispatch<React.SetStateAction<boolean>>;
  inspectorTab: "changes" | "files" | "session";
  setInspectorTab: React.Dispatch<React.SetStateAction<"changes" | "files" | "session">>;
  terminalOpen: boolean;
  setTerminalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  settingsOpen: boolean;
  setSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;

  settings: AppSettings;
  updateSettings: (next: AppSettings) => void;

  ompDetectInfo: OmpDetectResult | null;
  connectionStatus: "disconnected" | "connecting" | "ready" | "error";
  connectionError: string | null;

  workspaces: string[];
  activeWorkspace: string;
  selectWorkspace: (path: string) => Promise<void>;
  addWorkspaceViaDialog: () => Promise<void>;
  removeWorkspace: (path: string) => void;

  savedSessions: SavedSessionSummary[];
  refreshSessions: () => Promise<void>;
  activeSessionTitle: string;

  ompState: OmpSessionState;
  sessionStats: SessionStats | null;
  availableModels: ModelInfo[];
  availableCommands: SlashCommand[];
  todoPhases: TodoPhase[];
  gitStatus: GitStatusResult;
  refreshGitStatus: () => Promise<void>;

  entries: ChatEntry[];
  pendingUiRequests: ExtensionUiRequest[];
  rpcLog: RpcLogEntry[];
  composerDraft: string;
  setComposerDraft: React.Dispatch<React.SetStateAction<string>>;
  insertIntoComposer: (snippet: string) => void;

  startFreshSession: (cwdOverride?: string) => Promise<void>;
  resumeSavedSession: (session: SavedSessionSummary) => Promise<void>;
  reconnectOmp: () => Promise<void>;
  sendPrompt: (message: string, mode?: "prompt" | "steer" | "follow_up") => Promise<void>;
  abortTurn: () => Promise<void>;
  selectModel: (provider: string, modelId: string) => Promise<void>;
  selectThinkingLevel: (level: string) => Promise<void>;
  respondToUiRequest: (id: string, response: Record<string, unknown>) => Promise<void>;
  clearRpcLog: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = localStorage.getItem(STORAGE_THEME);
    return saved === "light" ? "light" : "dark";
  });

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<"changes" | "files" | "session">("changes");
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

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
  const [connectionStatus, setConnectionStatus] = useState<
    "disconnected" | "connecting" | "ready" | "error"
  >("disconnected");
  const [connectionError, setConnectionError] = useState<string | null>(null);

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

  const [activeWorkspace, setActiveWorkspace] = useState<string>(() => {
    return localStorage.getItem(STORAGE_ACTIVE_WORKSPACE) || "";
  });

  const [savedSessions, setSavedSessions] = useState<SavedSessionSummary[]>([]);
  const [activeSessionTitle, setActiveSessionTitle] = useState("New session");

  const [ompState, setOmpState] = useState<OmpSessionState>({});
  const [sessionStats, setSessionStats] = useState<SessionStats | null>(null);
  const [availableModels, setAvailableModels] = useState<ModelInfo[]>([]);
  const [availableCommands, setAvailableCommands] = useState<SlashCommand[]>([]);
  const [todoPhases, setTodoPhases] = useState<TodoPhase[]>([]);
  const [gitStatus, setGitStatus] = useState<GitStatusResult>({
    isGitRepo: false,
    branch: null,
    ahead: 0,
    behind: 0,
    files: [],
  });

  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [pendingUiRequests, setPendingUiRequests] = useState<ExtensionUiRequest[]>([]);
  const [rpcLog, setRpcLog] = useState<RpcLogEntry[]>([]);
  const [composerDraft, setComposerDraft] = useState("");

  const activeWorkspaceRef = useRef(activeWorkspace);
  activeWorkspaceRef.current = activeWorkspace;

  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const thinkingStartRef = useRef<number | null>(null);

  // Sync theme to document root
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove("dark", "light");
    root.classList.add(theme);
    localStorage.setItem(STORAGE_THEME, theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  }, []);

  const appendLog = useCallback((direction: "in" | "out" | "stderr", summary: string, raw: string) => {
    setRpcLog((prev) => {
      const next = [
        ...prev.slice(-149),
        { id: makeId("log"), direction, timestamp: Date.now(), summary, raw },
      ];
      return next;
    });
  }, []);

  const sendRawRpc = useCallback(
    async (payload: Record<string, unknown>) => {
      const cmdType = String(payload.type ?? "unknown");
      appendLog("out", cmdType, JSON.stringify(payload));
      await ompSendRpc(INSTANCE_ID, payload);
    },
    [appendLog]
  );

  const refreshGitStatus = useCallback(async (cwdOverride?: string) => {
    const target = cwdOverride ?? activeWorkspaceRef.current;
    if (!target) return;
    const status = await getGitStatus(target);
    setGitStatus(status);
  }, []);

  const refreshSessions = useCallback(async () => {
    const list = await listSavedSessions(undefined, 80);
    setSavedSessions(list);
  }, []);

  const requestSyncState = useCallback(async () => {
    try {
      await sendRawRpc({ id: makeId("state"), type: "get_state" });
      await sendRawRpc({ id: makeId("stats"), type: "get_session_stats" });
    } catch {
      // ignore if disconnected
    }
  }, [sendRawRpc]);

  const bootOmpForWorkspace = useCallback(
    async (cwd: string, resumePath?: string) => {
      setConnectionStatus("connecting");
      setConnectionError(null);
      setPendingUiRequests([]);
      setTodoPhases([]);

      try {
        const currentSettings = settingsRef.current;
        const detect = await ompStartSession({
          instanceId: INSTANCE_ID,
          cwd,
          ompPath: currentSettings.ompPath || undefined,
          resume: resumePath,
          noLsp: currentSettings.noLsp,
          profile: currentSettings.profile || undefined,
          extraEnv: parseExtraEnv(currentSettings.extraEnvText),
        });
        setOmpDetectInfo(detect);
        await refreshGitStatus(cwd);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setConnectionStatus("error");
        setConnectionError(msg);
      }
    },
    [refreshGitStatus]
  );

  // Subscribe to Tauri Rust omp-event / omp-stderr / omp-exit streams
  useEffect(() => {
    let cleanup: (() => void) | undefined;
    let mounted = true;

    subscribeOmpEvents(
      (env) => {
        if (!mounted || env.instanceId !== INSTANCE_ID) return;
        const ev = env.event;
        const type = String(ev.type ?? "");
        const rawStr = JSON.stringify(ev);
        if (type !== "message_update") {
          appendLog("in", type || "event", rawStr.slice(0, 2000));
        }

        if (type === "ready") {
          setConnectionStatus("ready");
          setConnectionError(null);
          // Query full state, models, stats, and existing messages (if resumed)
          void sendRawRpc({ id: makeId("state"), type: "get_state" });
          void sendRawRpc({ id: makeId("models"), type: "get_available_models" });
          void sendRawRpc({ id: makeId("stats"), type: "get_session_stats" });
          void sendRawRpc({ id: makeId("msgs"), type: "get_messages" });
          return;
        }

        if (type === "available_commands_update" && Array.isArray(ev.commands)) {
          setAvailableCommands(ev.commands as SlashCommand[]);
          return;
        }

        if (type === "command_output") {
          const text = String(ev.text ?? ev.output ?? "");
          if (text.trim()) {
            setEntries((prev) => [
              ...prev,
              {
                id: makeId("cmd"),
                kind: "command_output",
                command: typeof ev.command === "string" ? ev.command : undefined,
                text,
                isError: Boolean(ev.isError),
                timestamp: Date.now(),
              },
            ]);
          }
          return;
        }

        if (type === "response") {
          const command = String(ev.command ?? "");
          const success = Boolean(ev.success);
          const data = ev.data as Record<string, unknown> | undefined;

          if (!success && typeof ev.error === "string") {
            setEntries((prev) => [
              ...prev,
              {
                id: makeId("err"),
                kind: "system_notice",
                text: `${command}: ${ev.error}`,
                level: "error",
                timestamp: Date.now(),
              },
            ]);
            return;
          }

          if (command === "get_state" && data) {
            const stateData = data as unknown as OmpSessionState;
            setOmpState(stateData);
            if (Array.isArray(stateData.todoPhases)) {
              setTodoPhases(stateData.todoPhases);
            }
          } else if (command === "get_available_models" && data) {
            const list = Array.isArray(data.models) ? (data.models as ModelInfo[]) : [];
            setAvailableModels(list);
          } else if (command === "get_session_stats" && data) {
            setSessionStats(data as unknown as SessionStats);
          } else if (command === "get_messages" && data && Array.isArray(data.messages)) {
            if (data.messages.length > 0) {
              const hydrated = hydrateHistoryMessages(data.messages);
              setEntries(hydrated);
              const firstUser = hydrated.find((e) => e.kind === "user");
              if (firstUser && firstUser.kind === "user") {
                setActiveSessionTitle(firstUser.text.slice(0, 64));
              }
            }
          } else if (command === "set_model" && data) {
            setOmpState((prev) => ({ ...prev, model: data as unknown as ModelInfo }));
          } else if (command === "set_thinking_level") {
            void sendRawRpc({ id: makeId("state"), type: "get_state" });
          } else if (command === "new_session") {
            setEntries([]);
            setPendingUiRequests([]);
            setTodoPhases([]);
            setActiveSessionTitle("New session");
            void requestSyncState();
          }
          return;
        }

        if (type === "agent_start" || type === "turn_start") {
          setOmpState((prev) => ({ ...prev, isStreaming: true }));
          if (type === "agent_start") {
            thinkingStartRef.current = null;
          }
          return;
        }

        if (type === "message_start") {
          const msg = ev.message as Record<string, unknown> | undefined;
          if (msg && msg.role === "assistant") {
            setOmpState((prev) => ({ ...prev, isStreaming: true }));
            setEntries((prev) => {
              const last = prev[prev.length - 1];
              if (last && last.kind === "assistant" && last.isStreaming) {
                return prev;
              }
              return [
                ...prev,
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
              ];
            });
          }
          return;
        }

        if (type === "message_update") {
          const ame = ev.assistantMessageEvent as Record<string, unknown> | undefined;
          const msg = ev.message as Record<string, unknown> | undefined;

          setEntries((prev) => {
            const list = [...prev];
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
                if (thinkingStartRef.current && !cur.thinkingDurationMs) {
                  cur.thinkingDurationMs = Date.now() - thinkingStartRef.current;
                }
              } else if (evType === "thinking_delta" && delta) {
                if (!thinkingStartRef.current) thinkingStartRef.current = Date.now();
                cur.thinking += delta;
              } else if (evType === "thinking_end" && thinkingStartRef.current) {
                cur.thinkingDurationMs = Date.now() - thinkingStartRef.current;
              }
            } else if (msg && msg.role === "assistant") {
              const fullText = extractText(msg.content);
              const fullThinking = extractThinking(msg.content);
              if (fullText) cur.text = fullText;
              if (fullThinking) cur.thinking = fullThinking;
            }

            list[lastIdx] = cur;
            return list;
          });
          return;
        }

        if (type === "message_end") {
          const msg = ev.message as Record<string, unknown> | undefined;
          if (msg && msg.role === "assistant") {
            setEntries((prev) => {
              const list = [...prev];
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
              return list;
            });
          }
          return;
        }

        if (type === "tool_execution_start") {
          const toolCallId = String(ev.toolCallId ?? makeId("tc"));
          const toolName = String(ev.toolName ?? "tool");
          const args = (ev.args ?? {}) as Record<string, unknown>;

          setEntries((prev) => {
            const list = [...prev];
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
            const existing = cur.toolCalls.findIndex((t) => t.id === toolCallId);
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
                ? cur.toolCalls.map((t, i) => (i === existing ? nextTool : t))
                : [...cur.toolCalls, nextTool];
            list[lastIdx] = cur;
            return list;
          });
          return;
        }

        if (type === "tool_execution_update") {
          const toolCallId = String(ev.toolCallId ?? "");
          const { output, diff } = extractToolOutputAndDiff(ev.partialResult ?? ev.result);
          setEntries((prev) =>
            prev.map((entry) => {
              if (entry.kind !== "assistant") return entry;
              if (!entry.toolCalls.some((t) => t.id === toolCallId)) return entry;
              return {
                ...entry,
                toolCalls: entry.toolCalls.map((t) =>
                  t.id === toolCallId
                    ? { ...t, output: output || t.output, diff: diff ?? t.diff }
                    : t
                ),
              };
            })
          );
          return;
        }

        if (type === "tool_execution_end") {
          const toolCallId = String(ev.toolCallId ?? "");
          const isError = Boolean(ev.isError);
          const { output, diff } = extractToolOutputAndDiff(ev.result);

          setEntries((prev) =>
            prev.map((entry) => {
              if (entry.kind !== "assistant") return entry;
              if (!entry.toolCalls.some((t) => t.id === toolCallId)) return entry;
              return {
                ...entry,
                toolCalls: entry.toolCalls.map((t) =>
                  t.id === toolCallId
                    ? {
                        ...t,
                        status: isError ? "error" : "success",
                        output: output || t.output,
                        diff: diff ?? t.diff,
                        finishedAt: Date.now(),
                      }
                    : t
                ),
              };
            })
          );

          // Refresh git diff after mutating tools
          const toolName = String(ev.toolName ?? "");
          if (["edit", "write", "ast_edit", "bash"].includes(toolName)) {
            void refreshGitStatus();
          }
          if (toolName === "todo") {
            void requestSyncState();
          }
          return;
        }

        if (type === "agent_end" || type === "turn_end") {
          setOmpState((prev) => ({ ...prev, isStreaming: false }));
          setEntries((prev) =>
            prev.map((entry) =>
              entry.kind === "assistant" && entry.isStreaming
                ? { ...entry, isStreaming: false }
                : entry
            )
          );
          void requestSyncState();
          void refreshGitStatus();
          void refreshSessions();
          return;
        }

        if (type === "auto_compaction_start") {
          setOmpState((prev) => ({ ...prev, isCompacting: true }));
          return;
        }
        if (type === "auto_compaction_end") {
          setOmpState((prev) => ({ ...prev, isCompacting: false }));
          void requestSyncState();
          return;
        }

        if (type === "extension_ui_request") {
          const method = String(ev.method ?? "");
          const id = String(ev.id ?? makeId("ui"));

          // Passive HUD/status updates don't require user action
          if (method === "setWidget" || method === "setStatus" || method === "setTitle") {
            if (method === "setTitle" && typeof ev.title === "string") {
              setActiveSessionTitle(ev.title);
            }
            return;
          }
          if (method === "notify") {
            const text = String(ev.message ?? ev.text ?? "");
            if (text.trim()) {
              setEntries((prev) => [
                ...prev,
                {
                  id: makeId("n"),
                  kind: "system_notice",
                  text,
                  level: ev.notifyType === "error" ? "error" : ev.notifyType === "warning" ? "warn" : "info",
                  timestamp: Date.now(),
                },
              ]);
            }
            return;
          }
          if (method === "setEditorText" && typeof ev.text === "string") {
            setComposerDraft(ev.text);
            return;
          }

          // Interactive dialog / prompt / ask form — queue for user action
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
          setPendingUiRequests((prev) => [...prev.filter((r) => r.id !== id), req]);
          return;
        }
      },
      (stderrEnv) => {
        if (!mounted || stderrEnv.instanceId !== INSTANCE_ID) return;
        appendLog("stderr", "stderr", stderrEnv.line);
        // Surface actionable model/auth setup guidance cleanly
        if (
          stderrEnv.line.includes("No default model selected") ||
          stderrEnv.line.includes("ANTHROPIC_API_KEY") ||
          stderrEnv.line.includes("models.yml")
        ) {
          setConnectionStatus("error");
          setConnectionError((prev) =>
            prev ? `${prev}\n${stderrEnv.line}` : stderrEnv.line
          );
        }
      },
      (exitEnv) => {
        if (!mounted || exitEnv.instanceId !== INSTANCE_ID) return;
        appendLog("stderr", `exit (${exitEnv.code ?? "?"})`, exitEnv.reason);
        setOmpState((prev) => ({ ...prev, isStreaming: false }));
        setConnectionStatus((prev) => (prev === "error" ? "error" : "disconnected"));
      }
    ).then((fn) => {
      cleanup = fn;
    });

    return () => {
      mounted = false;
      cleanup?.();
    };
  }, [appendLog, refreshGitStatus, refreshSessions, requestSyncState, sendRawRpc]);

  // Initial bootstrap: detect omp, resolve default workspace, load sessions
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const detected = await ompDetect(settingsRef.current.ompPath || undefined);
      if (cancelled) return;
      setOmpDetectInfo(detected);

      let initialCwd = activeWorkspaceRef.current;
      if (!initialCwd) {
        initialCwd = await getDefaultWorkspaceDir();
        if (cancelled) return;
        setActiveWorkspace(initialCwd);
        localStorage.setItem(STORAGE_ACTIVE_WORKSPACE, initialCwd);
        setWorkspaces((prev) => {
          const next = prev.includes(initialCwd) ? prev : [initialCwd, ...prev];
          localStorage.setItem(STORAGE_WORKSPACES, JSON.stringify(next));
          return next;
        });
      }

      await refreshSessions();
      if (!cancelled && detected.found && initialCwd) {
        await bootOmpForWorkspace(initialCwd);
      } else if (!cancelled && initialCwd) {
        await refreshGitStatus(initialCwd);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [bootOmpForWorkspace, refreshGitStatus, refreshSessions]);

  // Global keyboard shortcuts (Claude Code / Vercel ergonomics)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "b") {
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
      } else if (e.key === "Escape" && ompState.isStreaming) {
        e.preventDefault();
        void sendRawRpc({ id: makeId("abort"), type: "abort" });
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [ompState.isStreaming, sendRawRpc]);

  const updateSettings = useCallback((next: AppSettings) => {
    setSettings(next);
    localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(next));
  }, []);

  const selectWorkspace = useCallback(
    async (path: string) => {
      setActiveWorkspace(path);
      localStorage.setItem(STORAGE_ACTIVE_WORKSPACE, path);
      setWorkspaces((prev) => {
        const next = prev.includes(path) ? prev : [path, ...prev];
        localStorage.setItem(STORAGE_WORKSPACES, JSON.stringify(next));
        return next;
      });
      setEntries([]);
      setActiveSessionTitle("New session");
      await bootOmpForWorkspace(path);
    },
    [bootOmpForWorkspace]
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

  const startFreshSession = useCallback(
    async (cwdOverride?: string) => {
      const targetCwd = cwdOverride ?? activeWorkspaceRef.current;
      setEntries([]);
      setPendingUiRequests([]);
      setTodoPhases([]);
      setActiveSessionTitle("New session");

      if (connectionStatus === "ready" && (!cwdOverride || cwdOverride === activeWorkspaceRef.current)) {
        try {
          await sendRawRpc({ id: makeId("new"), type: "new_session" });
          return;
        } catch {
          // fallback to clean restart
        }
      }
      if (targetCwd) {
        await bootOmpForWorkspace(targetCwd);
      }
    },
    [bootOmpForWorkspace, connectionStatus, sendRawRpc]
  );

  const resumeSavedSession = useCallback(
    async (session: SavedSessionSummary) => {
      const targetCwd = session.cwd || activeWorkspaceRef.current;
      if (targetCwd && targetCwd !== activeWorkspaceRef.current) {
        setActiveWorkspace(targetCwd);
        localStorage.setItem(STORAGE_ACTIVE_WORKSPACE, targetCwd);
        setWorkspaces((prev) => {
          const next = prev.includes(targetCwd) ? prev : [targetCwd, ...prev];
          localStorage.setItem(STORAGE_WORKSPACES, JSON.stringify(next));
          return next;
        });
      }
      setEntries([]);
      setActiveSessionTitle(session.title);
      await bootOmpForWorkspace(targetCwd || ".", session.path);
    },
    [bootOmpForWorkspace]
  );

  const reconnectOmp = useCallback(async () => {
    const detected = await ompDetect(settingsRef.current.ompPath || undefined);
    setOmpDetectInfo(detected);
    if (activeWorkspaceRef.current) {
      await ompStopSession(INSTANCE_ID);
      await bootOmpForWorkspace(activeWorkspaceRef.current);
    }
  }, [bootOmpForWorkspace]);

  const sendPrompt = useCallback(
    async (message: string, mode: "prompt" | "steer" | "follow_up" = "prompt") => {
      const trimmed = message.trim();
      if (!trimmed) return;

      // Handle !bash quick command just like Claude Code
      if (trimmed.startsWith("!") && trimmed.length > 1) {
        const cmd = trimmed.slice(1).trim();
        setEntries((prev) => [
          ...prev,
          { id: makeId("u"), kind: "user", text: trimmed, timestamp: Date.now() },
        ]);
        await sendRawRpc({ id: makeId("bash"), type: "bash", command: cmd });
        return;
      }

      if (!trimmed.startsWith("/")) {
        setEntries((prev) => [
          ...prev,
          { id: makeId("u"), kind: "user", text: trimmed, timestamp: Date.now() },
        ]);
        setActiveSessionTitle((prev) =>
          prev === "New session" ? trimmed.slice(0, 64) : prev
        );
      }

      if (mode === "steer") {
        await sendRawRpc({ id: makeId("steer"), type: "steer", message: trimmed });
      } else if (mode === "follow_up") {
        await sendRawRpc({ id: makeId("fu"), type: "follow_up", message: trimmed });
      } else {
        await sendRawRpc({ id: makeId("p"), type: "prompt", message: trimmed });
      }
    },
    [sendRawRpc]
  );

  const abortTurn = useCallback(async () => {
    await sendRawRpc({ id: makeId("abort"), type: "abort" });
    setOmpState((prev) => ({ ...prev, isStreaming: false }));
  }, [sendRawRpc]);

  const selectModel = useCallback(
    async (provider: string, modelId: string) => {
      await sendRawRpc({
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
      await sendRawRpc({
        id: makeId("think"),
        type: "set_thinking_level",
        level,
      });
      setOmpState((prev) => ({ ...prev, thinkingLevel: level }));
    },
    [sendRawRpc]
  );

  const respondToUiRequest = useCallback(
    async (id: string, response: Record<string, unknown>) => {
      await sendRawRpc({
        type: "extension_ui_response",
        id,
        ...response,
      });
      setPendingUiRequests((prev) => prev.filter((r) => r.id !== id));
    },
    [sendRawRpc]
  );

  const insertIntoComposer = useCallback((snippet: string) => {
    setComposerDraft((prev) => {
      if (!prev) return snippet;
      return prev.endsWith(" ") ? `${prev}${snippet}` : `${prev} ${snippet}`;
    });
  }, []);

  const clearRpcLog = useCallback(() => setRpcLog([]), []);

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
        settings,
        updateSettings,
        ompDetectInfo,
        connectionStatus,
        connectionError,
        workspaces,
        activeWorkspace,
        selectWorkspace,
        addWorkspaceViaDialog,
        removeWorkspace,
        savedSessions,
        refreshSessions,
        activeSessionTitle,
        ompState,
        sessionStats,
        availableModels,
        availableCommands,
        todoPhases,
        gitStatus,
        refreshGitStatus,
        entries,
        pendingUiRequests,
        rpcLog,
        composerDraft,
        setComposerDraft,
        insertIntoComposer,
        startFreshSession,
        resumeSavedSession,
        reconnectOmp,
        sendPrompt,
        abortTurn,
        selectModel,
        selectThinkingLevel,
        respondToUiRequest,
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
