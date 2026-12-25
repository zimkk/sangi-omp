mod manage;
mod omp;
mod providers;
mod sessions;
mod terminal;
mod updates;
mod workspace;

use manage::{
    create_skill, delete_mcp_server, list_instruction_docs, list_mcp_servers, list_skills,
    list_workspace_artifacts, save_mcp_server, ArtifactDoc, InstructionDoc, McpServerEntry,
    McpServerUpsert, SkillInfo,
};
use omp::{
    detect_omp, install_omp_cli, resolve_omp_binary, OmpDetectResult, OmpManager, OmpStartOptions,
};
use providers::{
    detect_installed_agents, get_providers_status, probe_local_llms, read_models_yml,
    refresh_omp_models, register_local_provider_in_models_yml, write_models_yml,
    DetectedAgentInfo, LocalLlmServerInfo, LocalProviderRegistration, ProvidersStatusResult,
};
use serde_json::Value;
use sessions::{delete_saved_session, export_text_file, list_saved_sessions, SavedSessionSummary};
use std::sync::Arc;
use tauri::{AppHandle, State};
use terminal::TerminalManager;
use updates::{
    check_omp_update, open_external, update_app, update_omp, AppUpdateResult, OmpUpdateCheck,
};
use workspace::{
    get_git_diff, get_git_status, git_checkout_branch, git_commit, git_commit_diff,
    git_create_worktree, git_discard_file, git_list_branches, git_list_worktrees, git_pull,
    git_push, git_recent_commits, git_remove_worktree, git_stage_all, git_stage_file,
    git_stash_action, git_unstage_all, git_unstage_file, read_workspace_file,
    search_workspace_files, write_workspace_file, FileContentResult, GitBranchInfo,
    GitCommitSummary, GitStatusResult, GitWorktreeInfo, WorkspaceFileEntry,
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
async fn omp_install_cli(
    app: AppHandle,
    force: Option<bool>,
    target_version: Option<String>,
) -> Result<OmpDetectResult, String> {
    install_omp_cli(app, force.unwrap_or(false), target_version).await
}

#[tauri::command]
async fn omp_check_update(custom_path: Option<String>) -> Result<OmpUpdateCheck, String> {
    check_omp_update(custom_path).await
}

#[tauri::command]
async fn omp_update(
    app: AppHandle,
    custom_path: Option<String>,
) -> Result<OmpDetectResult, String> {
    update_omp(app, custom_path).await
}

#[tauri::command]
async fn app_update(app: AppHandle) -> Result<AppUpdateResult, String> {
    update_app(app).await
}

/// Ends the app after an update: quits so the installer can replace it, or starts it again.
#[tauri::command]
async fn app_finish_update(
    app: AppHandle,
    state: State<'_, AppState>,
    restart: bool,
) -> Result<(), String> {
    state.terminal.kill_all();
    state.omp.stop_all().await;
    if restart {
        app.restart();
    }
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    open_external(&url)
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
fn sessions_list(cwd_filter: Option<String>, limit: Option<usize>) -> Vec<SavedSessionSummary> {
    list_saved_sessions(cwd_filter, limit.unwrap_or(80))
}

#[tauri::command]
fn sessions_delete(path: String) -> Result<(), String> {
    delete_saved_session(&path)
}

#[tauri::command]
fn sessions_export_file(path: String, content: String) -> Result<(), String> {
    export_text_file(&path, &content)
}

#[tauri::command]
fn workspace_search_files(
    cwd: String,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<WorkspaceFileEntry>, String> {
    search_workspace_files(&cwd, &query, limit.unwrap_or(80))
}

#[tauri::command]
fn workspace_read_file(cwd: String, relative_path: String) -> Result<FileContentResult, String> {
    read_workspace_file(&cwd, &relative_path)
}

#[tauri::command]
fn workspace_write_file(
    cwd: String,
    relative_path: String,
    content: String,
) -> Result<(), String> {
    write_workspace_file(&cwd, &relative_path, &content)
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
async fn workspace_git_stage(cwd: String, file_path: String) -> Result<(), String> {
    git_stage_file(&cwd, &file_path).await
}

#[tauri::command]
async fn workspace_git_unstage(cwd: String, file_path: String) -> Result<(), String> {
    git_unstage_file(&cwd, &file_path).await
}

#[tauri::command]
async fn workspace_git_stage_all(cwd: String) -> Result<(), String> {
    git_stage_all(&cwd).await
}

#[tauri::command]
async fn workspace_git_discard(
    cwd: String,
    file_path: String,
    untracked: bool,
) -> Result<(), String> {
    git_discard_file(&cwd, &file_path, untracked).await
}

#[tauri::command]
async fn workspace_git_commit(cwd: String, message: String) -> Result<String, String> {
    git_commit(&cwd, &message).await
}

#[tauri::command]
async fn workspace_git_worktrees(cwd: String) -> Result<Vec<GitWorktreeInfo>, String> {
    git_list_worktrees(&cwd).await
}

#[tauri::command]
async fn workspace_git_create_worktree(
    cwd: String,
    branch_name: String,
    custom_dir: Option<String>,
) -> Result<String, String> {
    git_create_worktree(&cwd, &branch_name, custom_dir).await
}

#[tauri::command]
async fn workspace_git_remove_worktree(
    cwd: String,
    worktree_path: String,
    force: bool,
) -> Result<(), String> {
    git_remove_worktree(&cwd, &worktree_path, force).await
}

#[tauri::command]
async fn workspace_git_unstage_all(cwd: String) -> Result<(), String> {
    git_unstage_all(&cwd).await
}

#[tauri::command]
async fn workspace_git_branches(cwd: String) -> Result<Vec<GitBranchInfo>, String> {
    git_list_branches(&cwd).await
}

#[tauri::command]
async fn workspace_git_checkout(
    cwd: String,
    branch: String,
    create_new: bool,
) -> Result<String, String> {
    git_checkout_branch(&cwd, &branch, create_new).await
}

#[tauri::command]
async fn workspace_git_pull(cwd: String) -> Result<String, String> {
    git_pull(&cwd).await
}

#[tauri::command]
async fn workspace_git_push(cwd: String) -> Result<String, String> {
    git_push(&cwd).await
}

#[tauri::command]
async fn workspace_git_stash(cwd: String, pop: bool) -> Result<String, String> {
    git_stash_action(&cwd, pop).await
}

#[tauri::command]
async fn workspace_git_commits(
    cwd: String,
    limit: Option<usize>,
) -> Result<Vec<GitCommitSummary>, String> {
    git_recent_commits(&cwd, limit.unwrap_or(20)).await
}

#[tauri::command]
async fn workspace_git_commit_diff(cwd: String, sha: String) -> Result<String, String> {
    git_commit_diff(&cwd, &sha).await
}

#[tauri::command]
fn workspace_default_dir() -> String {
    dirs::home_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| ".".to_string())
}

#[tauri::command]
fn manage_list_mcp(cwd: String) -> Vec<McpServerEntry> {
    list_mcp_servers(&cwd)
}

#[tauri::command]
fn manage_save_mcp(cwd: String, server: McpServerUpsert) -> Result<(), String> {
    save_mcp_server(&cwd, server)
}

#[tauri::command]
fn manage_delete_mcp(cwd: String, scope: String, name: String) -> Result<(), String> {
    delete_mcp_server(&cwd, &scope, &name)
}

#[tauri::command]
fn manage_list_skills(cwd: String) -> Vec<SkillInfo> {
    list_skills(&cwd)
}

#[tauri::command]
fn manage_create_skill(
    cwd: String,
    scope: String,
    name: String,
    description: String,
    body: String,
) -> Result<String, String> {
    create_skill(&cwd, &scope, &name, &description, &body)
}

#[tauri::command]
fn manage_list_instructions(cwd: String) -> Vec<InstructionDoc> {
    list_instruction_docs(&cwd)
}

#[tauri::command]
fn manage_list_artifacts(cwd: String) -> Vec<ArtifactDoc> {
    list_workspace_artifacts(&cwd)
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
fn pty_spawn_omp_login(
    app: AppHandle,
    state: State<'_, AppState>,
    pty_id: String,
    cwd: String,
    provider: Option<String>,
    omp_path: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let binary = resolve_omp_binary(omp_path.as_deref())
        .ok_or_else(|| "omp binary not found".to_string())?;
    let mut args = vec!["login".to_string()];
    if let Some(p) = provider.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        args.push(p.to_string());
    }
    state.terminal.spawn_command(
        app,
        pty_id,
        cwd,
        binary.to_string_lossy().to_string(),
        args,
        cols,
        rows,
    )
}

#[tauri::command]
async fn providers_status(omp_path: Option<String>) -> ProvidersStatusResult {
    get_providers_status(omp_path).await
}

#[tauri::command]
async fn providers_refresh_models(omp_path: Option<String>) -> Result<String, String> {
    refresh_omp_models(omp_path).await
}

#[tauri::command]
async fn providers_probe_local(custom_url: Option<String>) -> Vec<LocalLlmServerInfo> {
    probe_local_llms(custom_url).await
}

#[tauri::command]
fn providers_register_local(reg: LocalProviderRegistration) -> Result<String, String> {
    register_local_provider_in_models_yml(reg)
}

#[tauri::command]
fn providers_read_models_yml() -> Result<(String, String), String> {
    read_models_yml()
}

#[tauri::command]
fn providers_write_models_yml(content: String) -> Result<String, String> {
    write_models_yml(&content)
}

#[tauri::command]
async fn providers_detect_agents(omp_path: Option<String>) -> Vec<DetectedAgentInfo> {
    detect_installed_agents(omp_path).await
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
            omp_install_cli,
            omp_check_update,
            omp_update,
            app_update,
            app_finish_update,
            open_external_url,
            omp_start_session,
            omp_stop_session,
            omp_send_rpc,
            omp_list_running,
            sessions_list,
            sessions_delete,
            sessions_export_file,
            workspace_search_files,
            workspace_read_file,
            workspace_write_file,
            workspace_git_status,
            workspace_git_diff,
            workspace_git_stage,
            workspace_git_unstage,
            workspace_git_stage_all,
            workspace_git_discard,
            workspace_git_commit,
            workspace_git_worktrees,
            workspace_git_create_worktree,
            workspace_git_remove_worktree,
            workspace_git_unstage_all,
            workspace_git_branches,
            workspace_git_checkout,
            workspace_git_pull,
            workspace_git_push,
            workspace_git_stash,
            workspace_git_commits,
            workspace_git_commit_diff,
            workspace_default_dir,
            manage_list_mcp,
            manage_save_mcp,
            manage_delete_mcp,
            manage_list_skills,
            manage_create_skill,
            manage_list_instructions,
            manage_list_artifacts,
            pty_spawn,
            pty_spawn_omp_login,
            pty_write,
            pty_resize,
            pty_kill,
            providers_status,
            providers_refresh_models,
            providers_probe_local,
            providers_register_local,
            providers_read_models_yml,
            providers_write_models_yml,
            providers_detect_agents,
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
        .expect("error while running Sangi-omp");
}
