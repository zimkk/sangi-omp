import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import type {
  FileContentResult,
  GitStatusResult,
  OmpDetectResult,
  OmpStartOptions,
  SavedSessionSummary,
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
      error: "Running in browser preview mode. Launch via `bun run tauri:dev` for live Rust + omp runtime.",
    };
  }
  return invoke<OmpDetectResult>("omp_detect", {
    customPath: customPath && customPath.trim() ? customPath.trim() : null,
  });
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
  limit = 60
): Promise<SavedSessionSummary[]> {
  if (!isTauriRuntime()) return [];
  return invoke<SavedSessionSummary[]>("sessions_list", {
    cwdFilter: cwdFilter ?? null,
    limit,
  });
}

export async function searchWorkspaceFiles(
  cwd: string,
  query: string,
  limit = 50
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

export async function getDefaultWorkspaceDir(): Promise<string> {
  if (!isTauriRuntime()) return ".";
  return invoke<string>("workspace_default_dir");
}

export async function pickWorkspaceFolder(): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  const selected = await openDialog({
    directory: true,
    multiple: false,
    title: "Select workspace folder for Sangi-omj",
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
  onExit: (ptyId: string) => void
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  const u1 = await listen<PtyDataEnvelope>("pty-data", (e) => onData(e.payload));
  const u2 = await listen<{ ptyId: string }>("pty-exit", (e) => onExit(e.payload.ptyId));
  return () => {
    u1();
    u2();
  };
}
