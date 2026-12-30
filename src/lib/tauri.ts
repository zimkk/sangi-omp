import { CONNECTION_LOST, host, watchHost, leaveWorkspace } from "./workspaceHost";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow, UserAttentionType } from "@tauri-apps/api/window";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import type { LocalEvent, LocalStartOptions } from "./localAgents";
import type { LocalProgram } from "./localTools";
import type { Rect } from "./browser";
import type { BrowserLogs } from "./browserTools";
import type { PastAgent } from "./subagents";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import type {
  ArtifactDoc,
  ConnectedProvider,
  FileContentResult,
  LocalKind,
  GitBranchInfo,
  GitCommitSummary,
  GitStatusResult,
  GitWorktreeInfo,
  InstructionDoc,
  McpServerEntry,
  McpServerUpsert,
  OmpDetectResult,
  OmpInstallLogPayload,
  OmpStartOptions,
  ProviderScan,
  ProviderSetup,
  SavedSessionSummary,
  SessionAgent,
  SkillInfo,
  WorkspaceFileEntry,
  WorktreeMergeResult,
  WorktreeReview,
  ProjectInstructions,
} from "../types/omp";
import { isMacPlatform } from "./platform";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function ompDetect(customPath?: string): Promise<OmpDetectResult> {
  if (!isTauriRuntime()) {
    return {
      found: false,
      path: null,
      version: null,
      compatible: false,
      minVersion: "19.0.0",
      recommendedVersion: "19.4.11",
      error: "Running in browser preview mode. Launch via `bun run tauri:dev` for the live runtime.",
    };
  }
  return invoke<OmpDetectResult>("omp_detect", {
    customPath: customPath && customPath.trim() ? customPath.trim() : null,
  });
}

export async function ompInstallCli(
  force = false,
  targetVersion?: string
): Promise<OmpDetectResult> {
  if (!isTauriRuntime()) {
    throw new Error("Tauri desktop runtime is required to install the engine.");
  }
  return invoke<OmpDetectResult>("omp_install_cli", {
    force,
    targetVersion: targetVersion && targetVersion.trim() ? targetVersion.trim() : null,
  });
}

/** The newer version omp offers on its update channel, or null when it is up to date. */
export async function ompCheckUpdate(customPath?: string): Promise<{ available: string | null }> {
  return invoke("omp_check_update", { customPath: customPath?.trim() || null });
}

export async function ompUpdate(customPath?: string): Promise<OmpDetectResult> {
  return invoke("omp_update", { customPath: customPath?.trim() || null });
}

/** Installs the latest Sangi. `mustQuit` means the app has to close for that to finish. */
export async function appUpdate(): Promise<{ mustQuit: boolean }> {
  return invoke("app_update");
}

export async function appFinishUpdate(restart: boolean): Promise<void> {
  return leaveWorkspace(restart);
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(url, "_blank", "noopener");
    return;
  }
  return invoke("open_external_url", { url });
}

export async function subscribeOmpInstallLogs(
  onLog: (payload: OmpInstallLogPayload) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<OmpInstallLogPayload>("omp-install-log", (e) => onLog(e.payload));
}

/** What is chosen in the menu bar, which only a Mac has. */
export async function subscribeMenu(onChoice: (item: string) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<string>("menu", (e) => onChoice(e.payload));
}

export async function ompStartSession(options: OmpStartOptions): Promise<OmpDetectResult> {
  if (!isTauriRuntime()) {
    throw new Error("Tauri Rust runtime is required to start a session.");
  }
  return host<OmpDetectResult>("start", { options });
}

export async function ompStopSession(instanceId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return host("stop", { instanceId });
}

/** Changes the agents a running session can start from now on. */
export async function ompUpdateAgents(instanceId: string, agents: SessionAgent[]): Promise<void> {
  if (!isTauriRuntime()) return;
  return host<void>("updateAgents", { instanceId, agents }).catch((err) => {
    // A worker that outlived an update of Sangi does not know this request
    if (!String(err).startsWith(CONNECTION_LOST)) throw err;
  });
}

export async function ompSendRpc(
  instanceId: string,
  payload: Record<string, unknown>
): Promise<void> {
  if (!isTauriRuntime()) return;
  return host("send", { instanceId, payload });
}

/** The agents a saved session started. */
export async function listSessionAgents(sessionFile: string): Promise<PastAgent[]> {
  if (!isTauriRuntime()) return [];
  return invoke<PastAgent[]>("session_agents", { sessionFile });
}

/** The records of one of them, in omp's own format. */
export async function readSessionAgent(sessionFile: string, agentId: string): Promise<unknown[]> {
  if (!isTauriRuntime()) return [];
  return invoke<unknown[]>("session_agent_messages", { sessionFile, agentId });
}

/** The providers' own programs on this computer. Quick, unlike their status. */
export async function listLocalPrograms(): Promise<LocalKind[]> {
  if (!isTauriRuntime()) return [];
  return invoke<LocalKind[]>("local_agent_programs");
}

export async function localProgramStatus(kind: LocalKind): Promise<LocalProgram> {
  return invoke<LocalProgram>("local_agent_status", { kind });
}

export async function localAgentStart(options: LocalStartOptions): Promise<void> {
  return invoke("local_agent_start", { options });
}

export async function localAgentSend(runId: string, message: Record<string, unknown>): Promise<void> {
  return invoke("local_agent_send", { runId, message });
}

export async function localAgentStop(runId: string): Promise<void> {
  return invoke("local_agent_stop", { runId });
}

/** Keeps the chat of an agent with its session. */
export async function localAgentSave(
  sessionFile: string,
  agentId: string,
  records: Array<Record<string, unknown>>
): Promise<void> {
  return invoke("local_agent_save", { sessionFile, agentId, records });
}

export async function subscribeLocalAgents(onEvent: (event: LocalEvent) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<LocalEvent>("local-agent-event", (e) => onEvent(e.payload));
}

/** Lets the user pick files; resolves to their full paths. */
export async function pickFiles(name: string, extensions: string[]): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  return (await openDialog({ multiple: true, filters: [{ name, extensions }] })) ?? [];
}

export async function listSavedSessions(
  cwdFilter?: string,
  limit: number | null = 80
): Promise<SavedSessionSummary[]> {
  if (!isTauriRuntime()) return [];
  return invoke<SavedSessionSummary[]>("sessions_list", {
    cwdFilter: cwdFilter ?? null,
    limit,
  });
}

export async function deleteSavedSession(path: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("sessions_delete", { path });
}

export async function exportSessionToDisk(defaultFileName: string, content: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const target = await saveDialog({
    defaultPath: defaultFileName,
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });
  if (!target) return null;
  await invoke("sessions_export_file", { path: target, content });
  return target;
}

export async function searchWorkspaceFiles(
  cwd: string,
  query: string,
  limit = 60
): Promise<WorkspaceFileEntry[]> {
  if (!isTauriRuntime()) return [];
  return invoke<WorkspaceFileEntry[]>("workspace_search_files", {
    cwd,
    query,
    limit,
  });
}

export async function readWorkspaceFile(
  cwd: string,
  relativePath: string
): Promise<FileContentResult> {
  if (!isTauriRuntime()) {
    return { relativePath, content: "", lineCount: 0, truncated: false };
  }
  return invoke<FileContentResult>("workspace_read_file", { cwd, relativePath });
}

export async function writeWorkspaceFile(
  cwd: string,
  relativePath: string,
  content: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("workspace_write_file", { cwd, relativePath, content });
}

export async function getGitStatus(cwd: string): Promise<GitStatusResult> {
  if (!isTauriRuntime()) {
    return { isGitRepo: false, branch: null, ahead: 0, behind: 0, files: [] };
  }
  return invoke<GitStatusResult>("workspace_git_status", { cwd });
}

export async function getGitDiff(cwd: string, filePath?: string): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("workspace_git_diff", {
    cwd,
    filePath: filePath ?? null,
  });
}

export async function gitStageFile(cwd: string, filePath: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("workspace_git_stage", { cwd, filePath });
}

export async function gitUnstageFile(cwd: string, filePath: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("workspace_git_unstage", { cwd, filePath });
}

export async function gitStageAll(cwd: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("workspace_git_stage_all", { cwd });
}

export async function gitDiscardFile(
  cwd: string,
  filePath: string,
  untracked: boolean
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("workspace_git_discard", { cwd, filePath, untracked });
}

export async function gitCommit(cwd: string, message: string): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("workspace_git_commit", { cwd, message });
}

export async function gitListWorktrees(cwd: string): Promise<GitWorktreeInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<GitWorktreeInfo[]>("workspace_git_worktrees", { cwd });
}

export async function gitCreateWorktree(
  cwd: string,
  branchName: string,
  base?: string
): Promise<string> {
  if (!isTauriRuntime()) return cwd;
  return invoke<string>("workspace_git_create_worktree", {
    cwd,
    branchName,
    customDir: null,
    base: base ?? null,
  });
}

/** The main checkout when `cwd` is in a git worktree, else `cwd` itself. */
export async function getProjectRoot(cwd: string): Promise<string> {
  if (!isTauriRuntime()) return cwd;
  return (await invoke<string | null>("project_root", { cwd })) || cwd;
}

/** The instructions file omp reads in a project, or where a new one belongs. */
export async function getProjectInstructions(cwd: string): Promise<ProjectInstructions> {
  if (!isTauriRuntime()) return { path: "AGENTS.md", content: "", exists: false };
  return invoke<ProjectInstructions>("project_instructions", { cwd });
}

/** What omp remembers about a project, newest first. */
export async function getProjectMemory(cwd: string, profile?: string): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  return invoke<string[]>("project_memory", { cwd, profile: profile || null });
}

/** Changes one memory: without `next` it is removed, without `old` one is added. */
export async function updateProjectMemory(
  cwd: string,
  profile: string | undefined,
  old: string | null,
  next: string | null
): Promise<string[]> {
  if (!isTauriRuntime()) return [];
  return invoke<string[]>("project_memory_update", { cwd, profile: profile || null, old, new: next });
}

/** Lends the project's memory to a worktree, or collects what was learned there. */
export async function shareProjectMemory(
  project: string,
  worktree: string,
  profile: string | undefined,
  collect: boolean
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("project_memory_share", { project, worktree, profile: profile || null, collect });
}

export async function gitRemoveWorktree(
  cwd: string,
  worktreePath: string,
  force = false
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("workspace_git_remove_worktree", { cwd, worktreePath, force });
}

/** What a worktree changed, or null when `cwd` is not in a linked worktree. */
export async function getWorktreeReview(cwd: string): Promise<WorktreeReview | null> {
  if (!isTauriRuntime()) return null;
  return invoke<WorktreeReview | null>("workspace_worktree_review", { cwd });
}

export async function getWorktreeDiff(cwd: string): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("workspace_worktree_diff", { cwd });
}

export async function mergeWorktree(cwd: string, message: string): Promise<WorktreeMergeResult> {
  return invoke<WorktreeMergeResult>("workspace_worktree_merge", { cwd, message });
}

/** Deletes a worktree and its branch; `force` also when its work is not merged. */
export async function removeWorktree(cwd: string, force: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("workspace_worktree_remove", { cwd, force });
}

/** Shows a system notification and flags the app in the taskbar or dock. */
export async function notifyUser(title: string, body: string): Promise<void> {
  if (!isTauriRuntime()) return;
  const flag = getCurrentWindow().requestUserAttention(UserAttentionType.Informational);
  const granted = (await isPermissionGranted()) || (await requestPermission()) === "granted";
  if (granted) sendNotification({ title, body });
  await flag;
}

export async function gitUnstageAll(cwd: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("workspace_git_unstage_all", { cwd });
}

export async function gitListBranches(cwd: string): Promise<GitBranchInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<GitBranchInfo[]>("workspace_git_branches", { cwd });
}

export async function gitCheckoutBranch(
  cwd: string,
  branch: string,
  createNew = false
): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("workspace_git_checkout", { cwd, branch, createNew });
}

export async function gitPull(cwd: string): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("workspace_git_pull", { cwd });
}

export async function gitPush(cwd: string): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("workspace_git_push", { cwd });
}

export async function gitStash(cwd: string, pop = false): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("workspace_git_stash", { cwd, pop });
}

export async function gitRecentCommits(
  cwd: string,
  limit = 20
): Promise<GitCommitSummary[]> {
  if (!isTauriRuntime()) return [];
  return invoke<GitCommitSummary[]>("workspace_git_commits", { cwd, limit });
}

export async function gitCommitDiff(cwd: string, sha: string): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("workspace_git_commit_diff", { cwd, sha });
}

export async function listMcpServers(cwd: string): Promise<McpServerEntry[]> {
  if (!isTauriRuntime()) return [];
  return invoke<McpServerEntry[]>("manage_list_mcp", { cwd });
}

export async function saveMcpServer(cwd: string, server: McpServerUpsert): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("manage_save_mcp", { cwd, server });
}

export async function deleteMcpServer(cwd: string, scope: string, name: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("manage_delete_mcp", { cwd, scope, name });
}

export async function listSkills(cwd: string): Promise<SkillInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<SkillInfo[]>("manage_list_skills", { cwd });
}

export async function createSkill(
  cwd: string,
  scope: "project" | "user",
  name: string,
  description: string,
  body: string
): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("manage_create_skill", { cwd, scope, name, description, body });
}

export async function listInstructionDocs(cwd: string): Promise<InstructionDoc[]> {
  if (!isTauriRuntime()) return [];
  return invoke<InstructionDoc[]>("manage_list_instructions", { cwd });
}

export async function listWorkspaceArtifacts(cwd: string): Promise<ArtifactDoc[]> {
  if (!isTauriRuntime()) return [];
  return invoke<ArtifactDoc[]>("manage_list_artifacts", { cwd });
}

export async function getDefaultWorkspaceDir(): Promise<string> {
  if (!isTauriRuntime()) return ".";
  return invoke<string>("workspace_default_dir");
}

export async function pickWorkspaceFolder(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await openDialog({
    directory: true,
    multiple: false,
    title: "Select workspace folder for Sangi",
  });
  if (typeof selected === "string" && selected.trim()) {
    return selected;
  }
  return null;
}

export async function ptySpawn(
  ptyId: string,
  cwd: string,
  cols: number,
  rows: number
): Promise<void> {
  if (!isTauriRuntime()) return;
  return host("shell", { ptyId, cwd, cols, rows });
}

/** A sign-in that goes on: what the engine writes, and in the end how it went. */
export type SignInEvent =
  | { kind: "text"; text: string }
  | { kind: "error"; text: string }
  | { kind: "end"; code: number | null };

export const signInStart = (id: string, provider: string, setup: ProviderSetup) =>
  invoke<void>("sign_in_start", { id, provider, setup });
export const signInAnswer = (id: string, text: string) => invoke<void>("sign_in_answer", { id, text });
export const signInStop = (id: string) => invoke<void>("sign_in_stop", { id });
export const subscribeSignIn = (onEvent: (id: string, event: SignInEvent) => void) =>
  listen<{ id: string; event: SignInEvent }>("sign-in", (e) => onEvent(e.payload.id, e.payload.event));

/** A web browser that is installed on this computer. */
export interface InstalledBrowser {
  id: string;
  name: string;
  /** Links open in it. */
  default: boolean;
}
export const listBrowsers = () => invoke<InstalledBrowser[]>("browsers_list");
export const openInBrowser = (id: string, url: string) => invoke<void>("browsers_open", { id, url });

/** What is connected and what could be. `fresh` also asks every provider for its models. */
export async function scanProviders(setup: ProviderSetup, fresh = false): Promise<ProviderScan> {
  if (!isTauriRuntime()) {
    return {
      engineFound: false,
      error: null,
      offered: [],
      models: [],
      variables: [],
      programs: [],
      signedIn: [],
      openCode: [],
      servers: [],
      added: [],
      switchedOff: [],
    };
  }
  return invoke<ProviderScan>("providers_scan", { setup, fresh });
}

/** Rejects with the reason when the provider does not take the key. */
export async function saveProviderKey(setup: ProviderSetup, id: string, key: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("providers_save_key", { setup, id, key });
}

/** Lets the engine use a provider again that its settings switch off. */
export async function switchProviderOn(setup: ProviderSetup, id: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("providers_switch_on", { setup, id });
}

export async function disconnectProvider(setup: ProviderSetup, id: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("providers_disconnect", { setup, id });
}

export async function connectServer(
  setup: ProviderSetup,
  name: string,
  url: string,
  key: string
): Promise<ConnectedProvider> {
  return invoke<ConnectedProvider>("providers_connect_server", { setup, name, url, key });
}

export async function readModelsYml(setup: ProviderSetup): Promise<[string, string]> {
  if (!isTauriRuntime()) return ["~/.omp/agent/models.yml", "providers: {}\n"];
  return invoke<[string, string]>("providers_read_models_yml", { setup });
}

export async function writeModelsYml(setup: ProviderSetup, content: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("providers_write_models_yml", { setup, content });
}

export async function ptyWrite(ptyId: string, data: string): Promise<void> {
  if (!isTauriRuntime()) return;
  if (ptyId.startsWith("sangi-term-")) return host("write", { ptyId, data });
  return invoke("pty_write", { ptyId, data });
}

export async function ptyResize(
  ptyId: string,
  cols: number,
  rows: number
): Promise<void> {
  if (!isTauriRuntime()) return;
  if (ptyId.startsWith("sangi-term-")) return host("resize", { ptyId, cols, rows });
  return invoke("pty_resize", { ptyId, cols, rows });
}

export async function ptyKill(ptyId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  if (ptyId.startsWith("sangi-term-")) return host("kill", { ptyId });
  return invoke("pty_kill", { ptyId });
}

export interface OmpEventEnvelope {
  instanceId: string;
  event: Record<string, unknown>;
}

export interface OmpStderrEnvelope {
  instanceId: string;
  line: string;
}

export interface OmpExitEnvelope {
  instanceId: string;
  code: number | null;
  reason: string;
}

export interface PtyDataEnvelope {
  ptyId: string;
  data: string;
}

export async function subscribeOmpEvents(
  onEvent: (env: OmpEventEnvelope) => void,
  onStderr: (env: OmpStderrEnvelope) => void,
  onExit: (env: OmpExitEnvelope) => void
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const unlisteners = [
    watchHost("omp-event", onEvent),
    watchHost("omp-stderr", onStderr),
    watchHost("omp-exit", onExit),
  ];
  return () => {
    for (const u of unlisteners) u();
  };
}

export async function subscribePtyEvents(
  onData: (env: PtyDataEnvelope) => void,
  onExit: (ptyId: string, exitCode: number | null) => void
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const data = watchHost("pty-data", onData);
  const exit = watchHost<{ ptyId: string; exitCode?: number | null }>(
    "pty-exit", e => onExit(e.ptyId, e.exitCode ?? null)
  );
  const u1 = await listen<PtyDataEnvelope>("pty-data", (e) => onData(e.payload));
  const u2 = await listen<{ ptyId: string; exitCode?: number | null }>("pty-exit", (e) =>
    onExit(e.payload.ptyId, e.payload.exitCode ?? null)
  );
  return () => {
    data();
    exit();
    u1();
    u2();
  };
}

/** Scales the whole interface; 1 is 100%. */
let interfaceZoom = 1;
export async function setWebviewZoom(scale: number): Promise<void> {
  interfaceZoom = scale;
  if (!isTauriRuntime()) return;
  await getCurrentWebview().setZoom(scale);
}

/** What happens in a page of the browser pane. */
export interface BrowserEvent {
  page: string;
  kind: string;
  data: Record<string, unknown> | string | null;
}

let supported: Promise<boolean> | undefined;
/** Asked once: this also closes the pages from before the window was loaded again. */
export const browserSupported = (): Promise<boolean> =>
  (supported ??= isTauriRuntime() ? invoke<boolean>("browser_supported") : Promise.resolve(false));

export async function subscribeBrowser(onEvent: (event: BrowserEvent) => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<BrowserEvent>("browser-event", (e) => onEvent(e.payload));
}

/** Places are given in the window's own pixels. WebKit leaves the zoom out of its ratio. */
const physical = (rect: Rect | null) => {
  if (!rect) return null;
  const ratio = window.devicePixelRatio * (isMacPlatform() ? interfaceZoom : 1);
  const at = (v: number) => Math.round(v * ratio);
  const [x, y] = [at(rect.x), at(rect.y)];
  return { x, y, width: Math.max(0, at(rect.x + rect.width) - x), height: Math.max(0, at(rect.y + rect.height) - y) };
};

export const browserOpen = (page: string, url: string, rect: Rect | null, byAgent: boolean) =>
  invoke<void>("browser_open", { page, url, bounds: physical(rect), byAgent, private: false });
/** A page for signing in: it keeps nothing, and agents know nothing of it. */
export const browserOpenPrivate = (page: string, url: string) =>
  invoke<void>("browser_open", { page, url, bounds: null, byAgent: false, private: true });
export const browserClose = (page: string) => invoke<void>("browser_close", { page });
/** Without a place, or hidden, the page goes on out of sight. */
export const browserPlace = (page: string, rect: Rect | null, hidden = false) =>
  invoke<void>("browser_place", { page, bounds: physical(rect), hidden });
export const browserZoom = (page: string, factor: number) =>
  invoke<void>("browser_zoom", { page, factor });
export const browserGo = (page: string, url: string) => invoke<void>("browser_go", { page, url });
export const browserStep = (
  page: string,
  action: "back" | "forward" | "reload" | "stop" | "focus" | "leave" | "devtools"
) => invoke<void>("browser_step", { page, action });
export const browserAgentActive = (page: string, active: boolean) =>
  invoke<void>("browser_agent", { page, active });
export const browserCdp = <T>(page: string, method: string, params: Record<string, unknown> = {}) =>
  invoke<T>("browser_cdp", { page, method, params });
export const browserLogs = (page: string) => invoke<BrowserLogs>("browser_logs", { page });
export const browserClear = () => invoke<void>("browser_clear");
/** Addresses on this computer where something that serves pages is running. */
export const browserLocalServers = () => invoke<string[]>("browser_local_servers");
