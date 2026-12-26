mod browser;
#[cfg(windows)]
mod closing;
mod frames;
mod local_agents;
mod manage;
mod omp;
mod past_agents;
mod project;
mod providers;
mod session_files;
mod sessions;
mod terminal;
mod updates;
mod workspace;

use local_agents::{LocalAgentOptions, LocalAgents, Program, ProgramStatus};
use manage::{
    create_skill, delete_mcp_server, list_instruction_docs, list_mcp_servers, list_skills,
    list_workspace_artifacts, omp_agent_dir, save_mcp_server, ArtifactDoc, InstructionDoc, McpServerEntry,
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
    search_workspace_files, worktree_diff, worktree_merge, worktree_remove, worktree_review,
    write_workspace_file, FileContentResult, GitBranchInfo, GitCommitSummary, GitStatusResult,
    GitWorktreeInfo, WorkspaceFileEntry, WorktreeMergeResult, WorktreeReview,
};

pub struct AppState {
    pub omp: Arc<OmpManager>,
    pub local: Arc<LocalAgents>,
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
    state.local.stop_all().await;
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
    state.local.stop_session(&options.instance_id).await;
    state.omp.start(app, options).await
}

#[tauri::command]
async fn omp_stop_session(
    state: State<'_, AppState>,
    instance_id: String,
) -> Result<(), String> {
    state.local.stop_session(&instance_id).await;
    state.omp.stop(&instance_id).await
}

#[tauri::command]
async fn local_agent_status(kind: Program) -> ProgramStatus {
    local_agents::status(kind).await
}

#[tauri::command(async)]
fn local_agent_programs() -> Vec<Program> {
    local_agents::installed()
}

#[tauri::command]
async fn local_agent_start(
    app: AppHandle,
    state: State<'_, AppState>,
    options: LocalAgentOptions,
) -> Result<(), String> {
    state.local.start(app, options).await
}

#[tauri::command]
async fn local_agent_send(
    state: State<'_, AppState>,
    run_id: String,
    message: Value,
) -> Result<(), String> {
    state.local.send(&run_id, message).await
}

#[tauri::command]
async fn local_agent_stop(state: State<'_, AppState>, run_id: String) -> Result<(), String> {
    state.local.stop(&run_id).await;
    Ok(())
}

#[tauri::command]
async fn local_agent_list(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    Ok(state.local.list().await)
}

#[tauri::command(async)]
fn local_agent_save(
    session_file: String,
    agent_id: String,
    records: Vec<Value>,
) -> Result<(), String> {
    local_agents::save_chat(&session_file, &agent_id, &records)
}

#[tauri::command(async)]
fn omp_update_agents(
    instance_id: String,
    agents: Vec<session_files::SessionAgent>,
) -> Result<(), String> {
    session_files::update_agents(&instance_id, &agents).map_err(|e| e.to_string())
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

#[tauri::command(async)]
fn sessions_list(cwd_filter: Option<String>, limit: Option<usize>) -> Vec<SavedSessionSummary> {
    list_saved_sessions(cwd_filter, limit.unwrap_or(80))
}

/// Off the main thread: these files can be large.
#[tauri::command]
async fn session_agents(session_file: String) -> Result<Vec<past_agents::PastAgent>, String> {
    tauri::async_runtime::spawn_blocking(move || past_agents::list(&session_file))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn session_agent_messages(session_file: String, agent_id: String) -> Result<Vec<Value>, String> {
    tauri::async_runtime::spawn_blocking(move || past_agents::messages(&session_file, &agent_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command(async)]
fn sessions_delete(path: String) -> Result<(), String> {
    delete_saved_session(&path)
}

#[tauri::command]
fn sessions_export_file(path: String, content: String) -> Result<(), String> {
    export_text_file(&path, &content)
}

#[tauri::command(async)]
fn workspace_search_files(
    cwd: String,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<WorkspaceFileEntry>, String> {
    search_workspace_files(&cwd, &query, limit.unwrap_or(80))
}

#[tauri::command(async)]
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
    base: Option<String>,
) -> Result<String, String> {
    git_create_worktree(&cwd, &branch_name, custom_dir, base).await
}

/// The folder omp keeps a profile's settings, sessions and memories in.
pub(crate) fn agent_dir(profile: Option<&str>) -> Option<std::path::PathBuf> {
    let agent = omp_agent_dir()?;
    match (profile.filter(|p| !p.trim().is_empty()), agent.parent()) {
        (Some(profile), Some(root)) => {
            Some(root.join("profiles").join(profile.trim()).join("agent"))
        }
        _ => Some(agent),
    }
}

fn memory_dir(profile: Option<String>) -> Result<std::path::PathBuf, String> {
    agent_dir(profile.as_deref()).ok_or_else(|| "Cannot locate ~/.omp/agent".to_string())
}

#[tauri::command]
async fn project_root(cwd: String) -> String {
    project::project_root(&cwd).await
}

#[tauri::command]
async fn project_instructions(cwd: String) -> Result<project::ProjectInstructions, String> {
    project::read_instructions(&cwd)
}

#[tauri::command]
async fn project_memory(cwd: String, profile: Option<String>) -> Result<Vec<String>, String> {
    project::read_memory(&memory_dir(profile)?, &cwd)
}

#[tauri::command]
async fn project_memory_update(
    cwd: String,
    profile: Option<String>,
    old: Option<String>,
    new: Option<String>,
) -> Result<Vec<String>, String> {
    project::update_memory(&memory_dir(profile)?, &cwd, old.as_deref(), new.as_deref())
}

/// Lends the project's memory to a worktree, or brings back what was learned there.
#[tauri::command]
async fn project_memory_share(
    project: String,
    worktree: String,
    profile: Option<String>,
    collect: bool,
) -> Result<(), String> {
    let dir = memory_dir(profile)?;
    if collect {
        project::collect_memory(&dir, &project, &worktree)
    } else {
        project::lend_memory(&dir, &project, &worktree)
    }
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
async fn workspace_worktree_review(cwd: String) -> Result<Option<WorktreeReview>, String> {
    worktree_review(&cwd).await
}

#[tauri::command]
async fn workspace_worktree_diff(cwd: String) -> Result<String, String> {
    worktree_diff(&cwd).await
}

#[tauri::command]
async fn workspace_worktree_merge(cwd: String, message: String) -> Result<WorktreeMergeResult, String> {
    worktree_merge(&cwd, &message).await
}

#[tauri::command]
async fn workspace_worktree_remove(cwd: String, force: bool) -> Result<(), String> {
    worktree_remove(&cwd, force).await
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

#[tauri::command(async)]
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

#[tauri::command(async)]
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

#[tauri::command(async)]
fn manage_list_instructions(cwd: String) -> Vec<InstructionDoc> {
    list_instruction_docs(&cwd)
}

#[tauri::command(async)]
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
        .ok_or_else(|| "Sangi's engine was not found".to_string())?;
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
        true,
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

// Off the main thread: it waits for the programs to end
#[tauri::command(async)]
fn pty_kill(state: State<'_, AppState>, pty_id: String) -> Result<(), String> {
    state.terminal.kill(&pty_id)
}

#[tauri::command(async)]
fn pty_kill_all(state: State<'_, AppState>) {
    state.terminal.kill_all()
}

#[tauri::command]
fn browser_supported(app: AppHandle) -> bool {
    // Asked when the window loads. Pages from before a reload are known to nobody any more.
    let _ = app.run_on_main_thread(browser::close_all);
    cfg!(windows)
}

#[tauri::command]
async fn browser_open(
    app: AppHandle,
    page: String,
    url: String,
    bounds: Option<browser::Bounds>,
    by_agent: bool,
) -> Result<(), String> {
    browser::open(app, page, url, bounds, by_agent).await
}

#[tauri::command]
async fn browser_close(app: AppHandle, page: String) -> Result<(), String> {
    browser::close(app, page).await
}

#[tauri::command]
async fn browser_place(
    app: AppHandle,
    page: String,
    bounds: Option<browser::Bounds>,
    hidden: bool,
) -> Result<(), String> {
    browser::place(app, page, bounds, hidden).await
}

#[tauri::command]
async fn browser_zoom(app: AppHandle, page: String, factor: f64) -> Result<(), String> {
    browser::zoom(app, page, factor).await
}

#[tauri::command]
async fn browser_go(app: AppHandle, page: String, url: String) -> Result<(), String> {
    browser::go(app, page, url).await
}

#[tauri::command]
async fn browser_step(app: AppHandle, page: String, action: String) -> Result<(), String> {
    browser::step(app, page, action).await
}

#[tauri::command]
async fn browser_agent(app: AppHandle, page: String, active: bool) -> Result<(), String> {
    browser::agent(app, page, active).await
}

#[tauri::command]
async fn browser_cdp(
    app: AppHandle,
    page: String,
    method: String,
    params: Value,
) -> Result<Value, String> {
    browser::cdp(app, page, method, params).await
}

#[tauri::command]
async fn browser_logs(app: AppHandle, page: String) -> Result<browser::Logs, String> {
    browser::logs(app, page).await
}

/// The web servers that run on this computer.
#[tauri::command]
async fn browser_local_servers() -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(browser::local_servers)
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
async fn browser_clear(app: AppHandle) -> Result<(), String> {
    browser::clear(app).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    session_files::remove_stale();
    session_files::keep_fresh();
    std::thread::spawn(omp::login_path);
    let omp_manager = Arc::new(OmpManager::default());
    let local_agents = Arc::new(LocalAgents::default());
    let terminal_manager = Arc::new(TerminalManager::default());

    let omp_cleanup = omp_manager.clone();
    let local_cleanup = local_agents.clone();
    let term_cleanup = terminal_manager.clone();

    #[allow(unused_mut)]
    let mut context = tauri::generate_context!();
    // The bundle keeps its old name, by which older versions find it when they update
    #[cfg(target_os = "macos")]
    {
        context.package_info_mut().name = "Sangi".into();
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .manage(AppState {
            omp: omp_manager,
            local: local_agents,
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
            omp_update_agents,
            local_agent_programs,
            local_agent_status,
            local_agent_start,
            local_agent_send,
            local_agent_stop,
            local_agent_list,
            local_agent_save,
            omp_send_rpc,
            omp_list_running,
            sessions_list,
            sessions_delete,
            session_agents,
            session_agent_messages,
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
            project_root,
            project_instructions,
            project_memory,
            project_memory_update,
            project_memory_share,
            workspace_git_remove_worktree,
            workspace_worktree_review,
            workspace_worktree_diff,
            workspace_worktree_merge,
            workspace_worktree_remove,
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
            pty_kill_all,
            providers_status,
            providers_refresh_models,
            providers_probe_local,
            providers_register_local,
            providers_read_models_yml,
            providers_write_models_yml,
            providers_detect_agents,
            browser_supported,
            browser_open,
            browser_close,
            browser_place,
            browser_zoom,
            browser_go,
            browser_step,
            browser_agent,
            browser_cdp,
            browser_logs,
            browser_clear,
            browser_local_servers,
        ])
        .on_window_event(|_, event| {
            if let tauri::WindowEvent::Moved(_) = event {
                browser::window_moved();
            }
        })
        .build(context)
        .expect("error while running Sangi")
        .run(move |_app, event| {
            #[cfg(windows)]
            if let tauri::RunEvent::Ready = event {
                closing::watch(_app);
            }
            // Waited for here: once this returns the process is gone, and nothing cleans up
            if let tauri::RunEvent::Exit = event {
                browser::close_all();
                term_cleanup.kill_all();
                tauri::async_runtime::block_on(async {
                    local_cleanup.stop_all().await;
                    omp_cleanup.stop_all().await;
                });
            }
        });
}
