import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import type {
  ArtifactDoc,
  DetectedAgentInfo,
  FileContentResult,
  GitBranchInfo,
  GitCommitSummary,
  GitStatusResult,
  GitWorktreeInfo,
  InstructionDoc,
  LocalLlmServerInfo,
  LocalProviderRegistration,
  McpServerEntry,
  McpServerUpsert,
  OmpDetectResult,
  OmpInstallLogPayload,
  OmpStartOptions,
  ProvidersStatusResult,
  SavedSessionSummary,
  SkillInfo,
  WorkspaceFileEntry,
} from "../types/omp";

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
      error: "Running in browser preview mode. Launch via `bun run tauri:dev` for live Rust + omp runtime.",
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
    throw new Error("Tauri desktop runtime is required to install omp automatically.");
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

/** Installs the latest Sangi-omp. `mustQuit` means the app has to close for that to finish. */
export async function appUpdate(): Promise<{ mustQuit: boolean }> {
  return invoke("app_update");
}

export async function appFinishUpdate(restart: boolean): Promise<void> {
  return invoke("app_finish_update", { restart });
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

export async function ompStartSession(options: OmpStartOptions): Promise<OmpDetectResult> {
  if (!isTauriRuntime()) {
    throw new Error("Tauri Rust runtime is required to spawn omp --mode rpc-ui.");
  }
  return invoke<OmpDetectResult>("omp_start_session", { options });
}

export async function ompStopSession(instanceId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("omp_stop_session", { instanceId });
}

export async function ompSendRpc(
  instanceId: string,
  payload: Record<string, unknown>
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("omp_send_rpc", { instanceId, payload });
}

export async function listSavedSessions(
  cwdFilter?: string,
  limit = 80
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
  customDir?: string
): Promise<string> {
  if (!isTauriRuntime()) return cwd;
  return invoke<string>("workspace_git_create_worktree", {
    cwd,
    branchName,
    customDir: customDir ?? null,
  });
}

export async function gitRemoveWorktree(
  cwd: string,
  worktreePath: string,
  force = false
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("workspace_git_remove_worktree", { cwd, worktreePath, force });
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
    title: "Select workspace folder for Sangi-omp",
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
  return invoke("pty_spawn", { ptyId, cwd, cols, rows });
}

export async function ptySpawnOmpLogin(
  ptyId: string,
  cwd: string,
  provider?: string,
  ompPath?: string,
  cols = 96,
  rows = 18
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("pty_spawn_omp_login", {
    ptyId,
    cwd,
    provider: provider ?? null,
    ompPath: ompPath && ompPath.trim() ? ompPath.trim() : null,
    cols,
    rows,
  });
}

export async function getProvidersStatus(ompPath?: string): Promise<ProvidersStatusResult> {
  if (!isTauriRuntime()) {
    return {
      ompFound: false,
      totalModels: 0,
      providers: [],
      localClis: [],
      modelsYmlPath: null,
      modelsYmlExists: false,
    };
  }
  return invoke<ProvidersStatusResult>("providers_status", {
    ompPath: ompPath && ompPath.trim() ? ompPath.trim() : null,
  });
}

export async function refreshOmpModelsCatalog(ompPath?: string): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("providers_refresh_models", {
    ompPath: ompPath && ompPath.trim() ? ompPath.trim() : null,
  });
}

export async function probeLocalLlms(customUrl?: string): Promise<LocalLlmServerInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<LocalLlmServerInfo[]>("providers_probe_local", {
    customUrl: customUrl && customUrl.trim() ? customUrl.trim() : null,
  });
}

export async function registerLocalProvider(reg: LocalProviderRegistration): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("providers_register_local", { reg });
}

export async function readModelsYml(): Promise<[string, string]> {
  if (!isTauriRuntime()) return ["~/.omp/agent/models.yml", "providers:\n"];
  return invoke<[string, string]>("providers_read_models_yml");
}

export async function writeModelsYml(content: string): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("providers_write_models_yml", { content });
}

export async function detectInstalledAgents(ompPath?: string): Promise<DetectedAgentInfo[]> {
  if (!isTauriRuntime()) return [];
  return invoke<DetectedAgentInfo[]>("providers_detect_agents", {
    ompPath: ompPath && ompPath.trim() ? ompPath.trim() : null,
  });
}

export async function ptyWrite(ptyId: string, data: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("pty_write", { ptyId, data });
}

export async function ptyResize(
  ptyId: string,
  cols: number,
  rows: number
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("pty_resize", { ptyId, cols, rows });
}

export async function ptyKill(ptyId: string): Promise<void> {
  if (!isTauriRuntime()) return;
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
  const unlisteners: UnlistenFn[] = [];
  unlisteners.push(await listen<OmpEventEnvelope>("omp-event", (e) => onEvent(e.payload)));
  unlisteners.push(await listen<OmpStderrEnvelope>("omp-stderr", (e) => onStderr(e.payload)));
  unlisteners.push(await listen<OmpExitEnvelope>("omp-exit", (e) => onExit(e.payload)));
  return () => {
    for (const u of unlisteners) u();
  };
}

export async function subscribePtyEvents(
  onData: (env: PtyDataEnvelope) => void,
  onExit: (ptyId: string, exitCode: number | null) => void
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const u1 = await listen<PtyDataEnvelope>("pty-data", (e) => onData(e.payload));
  const u2 = await listen<{ ptyId: string; exitCode?: number | null }>("pty-exit", (e) =>
    onExit(e.payload.ptyId, e.payload.exitCode ?? null)
  );
  return () => {
    u1();
    u2();
  };
}
