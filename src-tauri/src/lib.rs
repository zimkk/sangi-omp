mod omp;
mod sessions;
mod terminal;
mod workspace;

use omp::{detect_omp, OmpDetectResult, OmpManager, OmpStartOptions};
use serde_json::Value;
use sessions::{list_saved_sessions, SavedSessionSummary};
use std::sync::Arc;
use tauri::{AppHandle, State};
use terminal::TerminalManager;
use workspace::{
    get_git_diff, get_git_status, read_workspace_file, search_workspace_files, FileContentResult,
    GitStatusResult, WorkspaceFileEntry,
};

pub struct AppState {
    pub omp: Arc<OmpManager>,
    pub terminal: Arc<TerminalManager>,
}

#[tauri::command]
async fn omp_detect(custom_path: Option<String>) -> OmpDetectResult {
    detect_omp(custom_path).await
}

#[tauri::command]
async fn omp_start_session(
    app: AppHandle,
    state: State<'_, AppState>,
    options: OmpStartOptions,
) -> Result<OmpDetectResult, String> {
    state.omp.start(app, options).await
}

#[tauri::command]
async fn omp_stop_session(
    state: State<'_, AppState>,
    instance_id: String,
) -> Result<(), String> {
    state.omp.stop(&instance_id).await
}

#[tauri::command]
async fn omp_send_rpc(
    state: State<'_, AppState>,
    instance_id: String,
    payload: Value,
) -> Result<(), String> {
    state.omp.send_rpc(&instance_id, payload).await
}

#[tauri::command]
async fn omp_list_running(state: State<'_, AppState>) -> Result<Vec<(String, String)>, String> {
    Ok(state.omp.list_running().await)
}

#[tauri::command]
fn sessions_list(
    cwd_filter: Option<String>,
    limit: Option<usize>,
) -> Vec<SavedSessionSummary> {
    list_saved_sessions(cwd_filter, limit.unwrap_or(50))
}

#[tauri::command]
fn workspace_search_files(
    cwd: String,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<WorkspaceFileEntry>, String> {
    search_workspace_files(&cwd, &query, limit.unwrap_or(60))
}

#[tauri::command]
fn workspace_read_file(cwd: String, relative_path: String) -> Result<FileContentResult, String> {
    read_workspace_file(&cwd, &relative_path)
}

#[tauri::command]
async fn workspace_git_status(cwd: String) -> GitStatusResult {
    get_git_status(&cwd).await
}

#[tauri::command]
async fn workspace_git_diff(cwd: String, file_path: Option<String>) -> Result<String, String> {
    get_git_diff(&cwd, file_path).await
}

#[tauri::command]
fn workspace_default_dir() -> String {
    dirs::home_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| ".".to_string())
}

#[tauri::command]
fn pty_spawn(
    app: AppHandle,
    state: State<'_, AppState>,
    pty_id: String,
    cwd: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.terminal.spawn(app, pty_id, cwd, cols, rows)
}

#[tauri::command]
fn pty_write(state: State<'_, AppState>, pty_id: String, data: String) -> Result<(), String> {
    state.terminal.write(&pty_id, &data)
}

#[tauri::command]
fn pty_resize(
    state: State<'_, AppState>,
    pty_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.terminal.resize(&pty_id, cols, rows)
}

#[tauri::command]
fn pty_kill(state: State<'_, AppState>, pty_id: String) -> Result<(), String> {
    state.terminal.kill(&pty_id)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let omp_manager = Arc::new(OmpManager::default());
    let terminal_manager = Arc::new(TerminalManager::default());

    let omp_cleanup = omp_manager.clone();
    let term_cleanup = terminal_manager.clone();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            omp: omp_manager,
            terminal: terminal_manager,
        })
        .invoke_handler(tauri::generate_handler![
            omp_detect,
            omp_start_session,
            omp_stop_session,
            omp_send_rpc,
            omp_list_running,
            sessions_list,
            workspace_search_files,
            workspace_read_file,
            workspace_git_status,
            workspace_git_diff,
            workspace_default_dir,
            pty_spawn,
            pty_write,
            pty_resize,
            pty_kill,
        ])
        .on_window_event(move |window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                let omp_c = omp_cleanup.clone();
                let term_c = term_cleanup.clone();
                if window.label() == "main" {
                    term_c.kill_all();
                    tauri::async_runtime::spawn(async move {
                        omp_c.stop_all().await;
                    });
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Sangi-omj");
}
