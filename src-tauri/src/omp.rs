use crate::frames::FrameJoiner;
#[cfg(unix)]
use crate::local_agents;
use crate::session_files::{self, SessionAgent};
use crate::user_env;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStderr, ChildStdin, Command};
use tokio::sync::Mutex;
use tokio::task::JoinHandle;

pub const MIN_COMPATIBLE_OMP_VERSION: &str = "19.0.0";
pub const RECOMMENDED_OMP_VERSION: &str = "19.4.11";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OmpDetectResult {
    pub found: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub compatible: bool,
    pub min_version: String,
    pub recommended_version: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OmpInstallLogPayload {
    pub line: String,
    pub stream: String, // "info" | "stdout" | "stderr"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OmpStartOptions {
    pub instance_id: String,
    pub cwd: String,
    pub omp_path: Option<String>,
    pub resume: Option<String>,
    pub model: Option<String>,
    pub smol: Option<String>,
    pub slow: Option<String>,
    pub plan: Option<String>,
    pub preset: Option<String>,
    pub thinking: Option<String>,
    pub no_lsp: Option<bool>,
    pub no_pty: Option<bool>,
    pub offline: Option<bool>,
    pub profile: Option<String>,
    pub import_from: Option<String>,
    pub approval_mode: Option<String>,
    pub extra_env: Option<HashMap<String, String>>,
    /// What the user's shell sets, which the desktop knows better than a worker of some days.
    #[serde(default)]
    pub user_env: Option<user_env::Vars>,
    pub add_dirs: Option<Vec<String>>,
    /// USD after which omp stops sending requests for this session, subagents included.
    pub max_cost: Option<f64>,
    /// Contents of an omp config overlay for this session only.
    pub config_overlay: Option<String>,
    /// Agents this session's lead can start, on top of omp's own.
    pub agents: Option<Vec<SessionAgent>>,
    /// Added to the lead's system prompt.
    pub team_brief: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OmpEventPayload {
    pub instance_id: String,
    pub event: Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OmpStderrPayload {
    pub instance_id: String,
    pub line: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OmpExitPayload {
    pub instance_id: String,
    pub code: Option<i32>,
    pub reason: String,
}

struct OmpProcess {
    generation: u64,
    stdin: Arc<Mutex<ChildStdin>>,
    child: Arc<Mutex<Child>>,
    #[cfg(unix)]
    pid: Option<u32>,
    cwd: String,
}

impl OmpProcess {
    async fn end(self) {
        // Not on Windows: there the background program that all sessions share always counts as
        // started by an engine, and ending what the engine started would end that one too
        #[cfg(unix)]
        if let Some(pid) = self.pid {
            local_agents::end_tree(&self.child, pid).await;
        }
        let end = async { self.child.lock().await.kill().await };
        let _ = tokio::time::timeout(std::time::Duration::from_secs(5), end).await;
    }
}

#[derive(Default)]
pub struct OmpManager {
    processes: Arc<Mutex<HashMap<String, OmpProcess>>>,
    next_gen: AtomicU64,
}

pub fn build_omp_args(opts: &OmpStartOptions) -> Vec<String> {
    let mut args = vec!["--mode".to_string(), "rpc-ui".to_string()];

    let cwd_path = PathBuf::from(&opts.cwd);
    if !opts.cwd.trim().is_empty() && cwd_path.exists() {
        args.push("--cwd".to_string());
        args.push(opts.cwd.clone());
        if let Some(home) = dirs::home_dir() {
            let canon_cwd = std::fs::canonicalize(&cwd_path).unwrap_or_else(|_| cwd_path.clone());
            let canon_home = std::fs::canonicalize(&home).unwrap_or(home);
            if canon_cwd == canon_home {
                args.push("--allow-home".to_string());
            }
        }
    }

    if let Some(resume) = opts.resume.as_deref().filter(|s| !s.trim().is_empty()) {
        args.push("--resume".to_string());
        args.push(resume.to_string());
    }
    if let Some(model) = opts.model.as_deref().filter(|s| !s.trim().is_empty()) {
        args.push("--model".to_string());
        args.push(model.to_string());
    }
    if let Some(smol) = opts.smol.as_deref().filter(|s| !s.trim().is_empty()) {
        args.push("--smol".to_string());
        args.push(smol.to_string());
    }
    if let Some(slow) = opts.slow.as_deref().filter(|s| !s.trim().is_empty()) {
        args.push("--slow".to_string());
        args.push(slow.to_string());
    }
    if let Some(plan) = opts.plan.as_deref().filter(|s| !s.trim().is_empty()) {
        args.push("--plan".to_string());
        args.push(plan.to_string());
    }
    if let Some(preset) = opts.preset.as_deref().filter(|s| !s.trim().is_empty()) {
        args.push("--preset".to_string());
        args.push(preset.to_string());
    }
    // omp's own default runs every tool without asking, which would leave the app's
    // permission modes with nothing to decide on.
    let approval_mode = opts
        .approval_mode
        .as_deref()
        .filter(|mode| matches!(*mode, "write" | "yolo"))
        .unwrap_or("always-ask");
    args.push("--approval-mode".to_string());
    args.push(approval_mode.to_string());
    if let Some(thinking) = opts.thinking.as_deref().filter(|s| !s.trim().is_empty()) {
        args.push("--thinking".to_string());
        args.push(thinking.to_string());
    }
    if opts.no_lsp.unwrap_or(false) {
        args.push("--no-lsp".to_string());
    }
    if opts.no_pty.unwrap_or(false) {
        args.push("--no-pty".to_string());
    }
    if opts.offline.unwrap_or(false) {
        args.push("--offline".to_string());
    }
    if let Some(profile) = opts.profile.as_deref().filter(|s| !s.trim().is_empty()) {
        args.push("--profile".to_string());
        args.push(profile.to_string());
    }
    if let Some(import_from) = opts.import_from.as_deref() {
        match import_from {
            "claude" => args.push("--from-claude".to_string()),
            "codex" => args.push("--from-codex".to_string()),
            "agy" => args.push("--from-agy".to_string()),
            _ => {}
        }
    }
    if let Some(max_cost) = opts.max_cost.filter(|c| c.is_finite() && *c > 0.0) {
        args.push("--max-cost".to_string());
        args.push(max_cost.to_string());
    }
    // Keep all Sangi sessions on OMP without user or project extension discovery.
    args.push("--no-extensions".to_string());
    for dir in opts.add_dirs.iter().flatten() {
        // omp refuses to start on a folder that is gone
        if PathBuf::from(dir).is_dir() {
            args.push("--add-dir".to_string());
            args.push(dir.clone());
        }
    }

    args
}

/// omp would start in some other folder and work there, so a missing one is an error.
fn check_session_folder(cwd: &str) -> Result<(), String> {
    if cwd.trim().is_empty() || PathBuf::from(cwd).is_dir() {
        return Ok(());
    }
    Err(format!("This session's folder no longer exists: {cwd}"))
}

/// How long the end of a program waits for the last lines it printed.
pub(crate) const LAST_WORDS_WAIT: std::time::Duration = std::time::Duration::from_secs(2);

/// Passes on what omp prints to stderr, unless another process has taken its place.
fn spawn_stderr_reader(
    app: crate::host::Events,
    instance_id: String,
    processes: Arc<Mutex<HashMap<String, OmpProcess>>>,
    generation: u64,
    stderr: ChildStderr,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut reader = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = reader.next_line().await {
            let is_current = {
                let guard = processes.lock().await;
                guard.get(&instance_id).map(|p| p.generation == generation).unwrap_or(false)
            };
            // Read on here too: a closed pipe would cut its clean-up short
            if !is_current {
                continue;
            }
            let trimmed = line.trim();
            if !trimmed.is_empty() {
                let _ = app.emit(
                    "omp-stderr",
                    OmpStderrPayload {
                        instance_id: instance_id.clone(),
                        line: trimmed.to_string(),
                    },
                );
            }
        }
    })
}

async fn write_rpc(stdin_arc: &Mutex<ChildStdin>, payload: Value) -> Result<(), String> {
    let mut line =
        serde_json::to_string(&payload).map_err(|e| format!("JSON encode error: {}", e))?;
    line.push('\n');

    let mut stdin = stdin_arc.lock().await;
    stdin
        .write_all(line.as_bytes())
        .await
        .map_err(|e| format!("Could not reach the engine: {}", e))?;
    stdin
        .flush()
        .await
        .map_err(|e| format!("Could not reach the engine: {}", e))?;
    Ok(())
}

impl OmpManager {
    pub async fn stop_all(&self) {
        let all: Vec<_> = self.processes.lock().await.drain().collect();
        let mut ending = tokio::task::JoinSet::new();
        for (instance_id, proc_handle) in all {
            ending.spawn(async move {
                proc_handle.end().await;
                session_files::remove(&instance_id);
            });
        }
        while ending.join_next().await.is_some() {}
    }

    pub async fn stop(&self, instance_id: &str) -> Result<(), String> {
        let removed = {
            let mut guard = self.processes.lock().await;
            guard.remove(instance_id)
        };
        if let Some(proc_handle) = removed {
            proc_handle.end().await;
        }
        session_files::remove(instance_id);
        Ok(())
    }

    pub async fn start(
        &self,
        app: crate::host::Events,
        opts: OmpStartOptions,
    ) -> Result<OmpDetectResult, String> {
        // The desktop has waited for the shell already
        match opts.user_env.clone() {
            Some(vars) => user_env::adopt(vars),
            None => user_env::ready().await,
        }
        // Stop any existing process under this instance_id first
        self.stop(&opts.instance_id).await?;
        check_session_folder(&opts.cwd)?;

        let binary = resolve_omp_binary(opts.omp_path.as_deref())
            .ok_or_else(|| "Sangi's engine was not found. Install it, or set where it is, in Settings under Engine.".to_string())?;

        let mut cmd = Command::new(&binary);
        cmd.args(build_omp_args(&opts));
        #[cfg(test)]
        if std::env::var_os("SANGI_TEST_WORKER").is_some() { cmd.arg("--no-session"); }
        let own_dir = crate::agent_dir(opts.profile.as_deref());
        cmd.args(
            session_files::write(
                &opts.instance_id,
                Path::new(&opts.cwd),
                own_dir.as_deref(),
                opts.config_overlay.as_deref(),
                opts.agents.as_deref().unwrap_or_default(),
                opts.team_brief.as_deref(),
            )
            .map_err(|e| format!("Could not write the session's settings: {}", e))?,
        );

        let cwd_path = PathBuf::from(&opts.cwd);
        if cwd_path.exists() {
            cmd.current_dir(&cwd_path);
        }

        user_env::apply(&mut cmd);
        if let Some(extra_env) = &opts.extra_env {
            for (k, v) in extra_env {
                if !k.trim().is_empty() {
                    cmd.env(k.trim(), v);
                }
            }
        }

        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        #[cfg(windows)]
        {
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        // Its own group, so that what it runs can be stopped with it
        #[cfg(unix)]
        cmd.process_group(0);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Could not start Sangi's engine ({}): {}", binary.display(), e))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Failed to attach stdin to the engine".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to attach stdout to the engine".to_string())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| "Failed to attach stderr to the engine".to_string())?;

        #[cfg(unix)]
        let pid = child.id();
        let generation = self.next_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let child_arc = Arc::new(Mutex::new(child));
        let stdin_arc = Arc::new(Mutex::new(stdin));

        {
            let mut guard = self.processes.lock().await;
            guard.insert(
                opts.instance_id.clone(),
                OmpProcess {
                    generation,
                    stdin: stdin_arc.clone(),
                    child: child_arc.clone(),
                    #[cfg(unix)]
                    pid,
                    cwd: opts.cwd.clone(),
                },
            );
        }

        let stderr_done = spawn_stderr_reader(
            app.clone(),
            opts.instance_id.clone(),
            self.processes.clone(),
            generation,
            stderr,
        );

        // Spawn stdout NDJSON reader with chunk reassembly + stale-generation guard
        let app_stdout = app;
        let instance_stdout = opts.instance_id.clone();
        let procs_stdout = self.processes.clone();
        let reply_pipe = stdin_arc.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(stdout).lines();
            let mut frames = FrameJoiner::default();

            while let Ok(Some(line)) = reader.next_line().await {
                let is_current = {
                    let guard = procs_stdout.lock().await;
                    guard
                        .get(&instance_stdout)
                        .map(|p| p.generation == generation)
                        .unwrap_or(false)
                };
                // Read on, as an engine that is being stopped can still print while it cleans up
                if !is_current {
                    continue;
                }

                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                match serde_json::from_str::<Value>(trimmed) {
                    Ok(val) => match frames.push(val) {
                        Ok(None) => {}
                        Ok(Some(event)) => {
                            if let Some(reply) = app_stdout.unattended_approval(&instance_stdout, &event) {
                                if write_rpc(&reply_pipe, reply).await.is_ok() { continue; }
                            }
                            let _ = app_stdout.emit(
                                "omp-event",
                                OmpEventPayload { instance_id: instance_stdout.clone(), event },
                            );
                        }
                        Err(line) => {
                            let _ = app_stdout.emit(
                                "omp-stderr",
                                OmpStderrPayload { instance_id: instance_stdout.clone(), line },
                            );
                        }
                    },
                    Err(_) => {
                        // Non-JSON diagnostic line (e.g. "No default model selected...")
                        let _ = app_stdout.emit(
                            "omp-stderr",
                            OmpStderrPayload {
                                instance_id: instance_stdout.clone(),
                                line: trimmed.to_string(),
                            },
                        );
                    }
                }
            }

            // Reap the child cleanly and only emit `omp-exit` if this generation is still active
            let exit_code = {
                let mut child = child_arc.lock().await;
                child.wait().await.ok().and_then(|s| s.code())
            };
            // Its last words say why it quit, so they go first. A program it left running can
            // hold stderr open, so this does not wait for long.
            let _ = tokio::time::timeout(LAST_WORDS_WAIT, stderr_done).await;
            let should_emit_exit = {
                let mut guard = procs_stdout.lock().await;
                if guard
                    .get(&instance_stdout)
                    .map(|p| p.generation == generation)
                    .unwrap_or(false)
                {
                    guard.remove(&instance_stdout);
                    true
                } else {
                    false
                }
            };
            if should_emit_exit {
                let _ = app_stdout.emit(
                    "omp-exit",
                    OmpExitPayload {
                        instance_id: instance_stdout,
                        code: exit_code,
                        reason: "The engine exited".to_string(),
                    },
                );
            }
        });

        let version = probe_omp_version(&binary).await;
        let compatible = version
            .as_deref()
            .map(|v| is_omp_version_compatible(v, MIN_COMPATIBLE_OMP_VERSION))
            .unwrap_or(true);

        Ok(OmpDetectResult {
            found: true,
            path: Some(binary.to_string_lossy().to_string()),
            version,
            compatible,
            min_version: MIN_COMPATIBLE_OMP_VERSION.to_string(),
            recommended_version: RECOMMENDED_OMP_VERSION.to_string(),
            error: None,
        })
    }

    pub async fn send_rpc(&self, instance_id: &str, payload: Value) -> Result<(), String> {
        let stdin_arc = {
            let guard = self.processes.lock().await;
            guard
                .get(instance_id)
                .map(|p| p.stdin.clone())
                .ok_or_else(|| format!("This session is not running ({})", instance_id))?
        };

        write_rpc(&stdin_arc, payload).await
    }

    pub async fn list_running(&self) -> Vec<(String, String)> {
        let guard = self.processes.lock().await;
        guard
            .iter()
            .map(|(id, proc_handle)| (id.clone(), proc_handle.cwd.clone()))
            .collect()
    }
}

pub fn resolve_omp_binary(custom_path: Option<&str>) -> Option<PathBuf> {
    if let Some(custom) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(custom);
        if p.is_file() {
            return Some(p);
        }
    }

    let bin_name = if cfg!(windows) { "omp.exe" } else { "omp" };
    let search_path = user_env::search_path();
    for dir in std::env::split_paths(&search_path) {
        let candidate = dir.join(bin_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

async fn probe_omp_version(binary: &Path) -> Option<String> {
    let mut cmd = Command::new(binary);
    cmd.arg("--version");
    user_env::apply(&mut cmd);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd.output().await.ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if text.is_empty() {
        None
    } else {
        Some(text.lines().next().unwrap_or(&text).trim().to_string())
    }
}

pub fn parse_semver_triplet(raw: &str) -> Option<(u64, u64, u64)> {
    // Handles strings like "omp v19.4.11", "v19.4.11-canary.1", "19.4.11"
    for token in raw.split(|c: char| c.is_whitespace() || c == '/') {
        let cleaned = token.trim_start_matches('v');
        let core = cleaned.split('-').next().unwrap_or(cleaned);
        let parts: Vec<&str> = core.split('.').collect();
        if parts.len() >= 3 {
            if let (Ok(maj), Ok(min), Ok(pat)) = (
                parts[0].parse::<u64>(),
                parts[1].parse::<u64>(),
                parts[2].parse::<u64>(),
            ) {
                return Some((maj, min, pat));
            }
        }
    }
    None
}

pub fn is_omp_version_compatible(raw_version: &str, min_version: &str) -> bool {
    match (
        parse_semver_triplet(raw_version),
        parse_semver_triplet(min_version),
    ) {
        (Some(cur), Some(min)) => cur >= min,
        // If version output couldn't be parsed (e.g. custom dev build), don't block the user
        _ => true,
    }
}

pub fn build_omp_install_command(target_version: Option<&str>) -> (String, Vec<String>) {
    let clean_ver = target_version
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.trim_start_matches('v'));

    if cfg!(windows) {
        let script = if let Some(ver) = clean_ver {
            format!(
                "$env:OMP_VERSION='v{}'; irm https://omp.sh/install.ps1 | iex",
                ver
            )
        } else {
            "irm https://omp.sh/install.ps1 | iex".to_string()
        };
        (
            "powershell".to_string(),
            vec![
                "-NoProfile".to_string(),
                "-ExecutionPolicy".to_string(),
                "Bypass".to_string(),
                "-Command".to_string(),
                script,
            ],
        )
    } else {
        let script = if let Some(ver) = clean_ver {
            format!(
                "curl -fsSL https://omp.sh/install | sh -s -- --binary --ref v{}",
                ver
            )
        } else {
            "curl -fsSL https://omp.sh/install | sh -s -- --binary".to_string()
        };
        ("sh".to_string(), vec!["-c".to_string(), script])
    }
}

pub async fn detect_omp(custom_path: Option<String>) -> OmpDetectResult {
    // Only the user's shell may know where it is
    if resolve_omp_binary(custom_path.as_deref()).is_none() {
        user_env::ready().await;
    }
    match resolve_omp_binary(custom_path.as_deref()) {
        Some(path) => {
            let version = probe_omp_version(&path).await;
            let compatible = version
                .as_deref()
                .map(|v| is_omp_version_compatible(v, MIN_COMPATIBLE_OMP_VERSION))
                .unwrap_or(true);
            OmpDetectResult {
                found: true,
                path: Some(path.to_string_lossy().to_string()),
                version,
                compatible,
                min_version: MIN_COMPATIBLE_OMP_VERSION.to_string(),
                recommended_version: RECOMMENDED_OMP_VERSION.to_string(),
                error: None,
            }
        }
        None => OmpDetectResult {
            found: false,
            path: None,
            version: None,
            compatible: false,
            min_version: MIN_COMPATIBLE_OMP_VERSION.to_string(),
            recommended_version: RECOMMENDED_OMP_VERSION.to_string(),
            error: Some(
                "Sangi's engine is not installed yet. Sangi can install it for you."
                    .to_string(),
            ),
        },
    }
}

pub fn emit_install_log(app: &AppHandle, stream: &str, line: String) {
    let _ = app.emit(
        "omp-install-log",
        OmpInstallLogPayload {
            line,
            stream: stream.to_string(),
        },
    );
}

/// Forwards each line a process prints to the install log and returns the last one.
async fn forward_lines<R: tokio::io::AsyncRead + Unpin>(
    app: AppHandle,
    output: Option<R>,
    stream: &'static str,
) -> String {
    let mut last = String::new();
    let Some(output) = output else {
        return last;
    };
    let mut reader = BufReader::new(output);
    let mut buf = Vec::new();
    // Read bytes: Windows tools print in the console's code page, which is rarely UTF-8
    while matches!(reader.read_until(b'\n', &mut buf).await, Ok(n) if n > 0) {
        let line = String::from_utf8_lossy(&buf).trim().to_string();
        buf.clear();
        if !line.is_empty() {
            emit_install_log(&app, stream, line.clone());
            last = line;
        }
    }
    last
}

/// Runs an installer or updater, showing its output live. Returns the last line it printed;
/// fails with the last error line when it exits with an error.
pub async fn run_logged(app: &AppHandle, mut cmd: Command) -> Result<String, String> {
    user_env::apply(&mut cmd);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd.spawn().map_err(|e| format!("could not start: {}", e))?;
    let out_task = tokio::spawn(forward_lines(app.clone(), child.stdout.take(), "stdout"));
    let err_task = tokio::spawn(forward_lines(app.clone(), child.stderr.take(), "stderr"));
    let status = child.wait().await.map_err(|e| e.to_string())?;
    let last_out = out_task.await.unwrap_or_default();
    let last_err = err_task.await.unwrap_or_default();

    if status.success() {
        return Ok(last_out);
    }
    Err([last_err, last_out]
        .into_iter()
        .find(|l| !l.is_empty())
        .unwrap_or_else(|| format!("exit code {:?}", status.code())))
}

pub async fn install_omp_cli(
    app: AppHandle,
    force: bool,
    target_version: Option<String>,
) -> Result<OmpDetectResult, String> {
    let emit_log = |stream: &str, line: String| emit_install_log(&app, stream, line);

    // One that only the user's shell knows the way to must not get a second beside it
    user_env::ready().await;
    // Always check first: skip automatically if compatible omp is already installed
    let existing = detect_omp(None).await;
    if existing.found && existing.compatible && !force {
        emit_log(
            "info",
            format!(
                "Oh My Pi ({}) already installed at {} — skipping installation.",
                existing.version.as_deref().unwrap_or("omp"),
                existing.path.as_deref().unwrap_or("PATH")
            ),
        );
        return Ok(existing);
    }

    let (prog, args) = build_omp_install_command(target_version.as_deref());
    emit_log(
        "info",
        format!("Installing the engine ({} or later)…", MIN_COMPATIBLE_OMP_VERSION),
    );
    emit_log("info", format!("$ {} {}", prog, args.join(" ")));

    let mut cmd = Command::new(&prog);
    cmd.args(&args);
    run_logged(&app, cmd).await.map_err(|e| {
        format!(
            "The installation failed: {}. Check your connection, or install omp yourself from https://omp.sh.",
            e
        )
    })?;

    let after = detect_omp(None).await;
    if !after.found {
        return Err(
            "The installation finished, but the engine was not found. You can set where it is in Settings under Engine."
                .to_string(),
        );
    }

    emit_log(
        "info",
        format!(
            "✓ Verified {} at {}",
            after.version.as_deref().unwrap_or("omp"),
            after.path.as_deref().unwrap_or("PATH")
        ),
    );
    Ok(after)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn resolve_omp_binary_prefers_existing_custom_file_and_ignores_missing() {
        let tmp = std::env::temp_dir().join(format!("sangi_omp_test_{}", std::process::id()));
        let _ = fs::create_dir_all(&tmp);
        let fake_bin = tmp.join("fake_omp");
        fs::write(&fake_bin, "#!/bin/sh\necho omp/test\n").unwrap();

        let resolved = resolve_omp_binary(Some(fake_bin.to_str().unwrap()));
        assert_eq!(resolved, Some(fake_bin.clone()));

        let missing = tmp.join("definitely_does_not_exist_9999");
        let fallback = resolve_omp_binary(Some(missing.to_str().unwrap()));
        assert_ne!(fallback, Some(missing));

        let _ = fs::remove_dir_all(&tmp);
    }

    /// One engine cleans up when it is asked to end, the other does not listen.
    #[cfg(unix)]
    #[tokio::test]
    async fn stopping_ends_what_the_engine_started() {
        use std::os::unix::fs::PermissionsExt;
        let root = std::env::temp_dir().join(format!("sangi_stop_{}", std::process::id()));
        let mgr = OmpManager::default();
        for (name, on_term) in [("polite", "echo x > asked; exit"), ("deaf", "")] {
            let dir = root.join(name);
            fs::create_dir_all(&dir).unwrap();
            let engine = dir.join("omp");
            let script = format!(
                "#!/bin/sh\n[ \"$1\" = --version ] && exit\ntrap '{on_term}' TERM\n\
                 (echo x > began; sleep 6; echo x > ended) &\nwait\n"
            );
            fs::write(&engine, script).unwrap();
            fs::set_permissions(&engine, fs::Permissions::from_mode(0o755)).unwrap();
            let opts = serde_json::from_value(serde_json::json!({
                "instanceId": format!("test_stop_{name}_{}", std::process::id()),
                "cwd": dir, "ompPath": engine,
            }));
            mgr.start(Default::default(), opts.unwrap()).await.unwrap();
        }
        for _ in 0..100 {
            if ["polite", "deaf"].iter().all(|name| root.join(name).join("began").exists()) {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        mgr.stop_all().await;
        assert!(mgr.list_running().await.is_empty());
        assert!(root.join("polite/asked").exists());
        tokio::time::sleep(std::time::Duration::from_secs(7)).await;
        for name in ["polite", "deaf"] {
            assert!(root.join(name).join("began").exists());
            assert!(!root.join(name).join("ended").exists(), "{name} left a program running");
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn omp_manager_handles_missing_instance_gracefully() {
        let mgr = OmpManager::default();
        assert!(mgr.list_running().await.is_empty());
        assert!(mgr.stop("non-existent-tab").await.is_ok());

        let err = mgr
            .send_rpc("non-existent-tab", serde_json::json!({"type": "get_state"}))
            .await
            .unwrap_err();
        assert!(err.contains("not running"));
    }

    #[test]
    fn build_omp_args_maps_all_cli_flags_accurately() {
        let tmp = std::env::temp_dir();
        let opts = OmpStartOptions {
            instance_id: "tab-1".to_string(),
            cwd: tmp.to_string_lossy().to_string(),
            omp_path: None,
            resume: Some("/tmp/session.jsonl".to_string()),
            model: Some("anthropic/claude-sonnet-4-6".to_string()),
            smol: Some("anthropic/claude-haiku-4-5".to_string()),
            slow: Some("anthropic/claude-opus-4-6".to_string()),
            plan: Some("openai/o3".to_string()),
            preset: Some("fast".to_string()),
            thinking: Some("high".to_string()),
            no_lsp: Some(true),
            no_pty: Some(true),
            offline: Some(true),
            profile: Some("work".to_string()),
            import_from: Some("claude".to_string()),
            approval_mode: Some("always-ask".to_string()),
            extra_env: None,
            user_env: None,
            add_dirs: None,
            max_cost: Some(2.5),
            config_overlay: None,
            agents: None,
            team_brief: None,
        };
        let args = build_omp_args(&opts);
        assert_eq!(&args[0..2], &["--mode", "rpc-ui"]);
        assert!(args.windows(2).any(|w| w == ["--cwd", tmp.to_string_lossy().as_ref()]));
        assert!(args.windows(2).any(|w| w == ["--resume", "/tmp/session.jsonl"]));
        assert!(args.windows(2).any(|w| w == ["--model", "anthropic/claude-sonnet-4-6"]));
        assert!(args.windows(2).any(|w| w == ["--smol", "anthropic/claude-haiku-4-5"]));
        assert!(args.windows(2).any(|w| w == ["--slow", "anthropic/claude-opus-4-6"]));
        assert!(args.windows(2).any(|w| w == ["--plan", "openai/o3"]));
        assert!(args.windows(2).any(|w| w == ["--preset", "fast"]));
        assert!(args.windows(2).any(|w| w == ["--thinking", "high"]));
        assert!(args.contains(&"--no-lsp".to_string()));
        assert!(args.contains(&"--no-pty".to_string()));
        assert!(args.contains(&"--offline".to_string()));
        assert!(args.contains(&"--no-extensions".to_string()));
        assert!(args.windows(2).any(|w| w == ["--profile", "work"]));
        assert!(args.windows(2).any(|w| w == ["--max-cost", "2.5"]));
        assert!(args.contains(&"--from-claude".to_string()));
        assert!(args.windows(2).any(|w| w == ["--approval-mode", "always-ask"]));
    }

    #[test]
    fn build_omp_args_adds_only_folders_that_exist() {
        let tmp = std::env::temp_dir().to_string_lossy().to_string();
        let opts: OmpStartOptions = serde_json::from_value(serde_json::json!({
            "instanceId": "tab-1",
            "cwd": "",
            "noExtensions": false, // Legacy settings must not re-enable extension discovery.
            "addDirs": [tmp.clone(), "/no/such/folder/sangi"],
            "maxCost": 0.0,
        }))
        .unwrap();
        let args = build_omp_args(&opts);
        assert!(args.windows(2).any(|w| w == ["--add-dir", tmp.as_str()]));
        assert_eq!(args.iter().filter(|a| *a == "--add-dir").count(), 1);
        assert!(args.contains(&"--no-extensions".to_string()));
        assert!(!args.contains(&"--max-cost".to_string()), "0 means no limit");
    }

    #[test]
    fn a_missing_session_folder_is_an_error() {
        let tmp = std::env::temp_dir();
        assert!(check_session_folder("").is_ok());
        assert!(check_session_folder(&tmp.to_string_lossy()).is_ok());
        let gone = tmp.join("sangi-no-such-folder").to_string_lossy().to_string();
        assert!(check_session_folder(&gone).unwrap_err().contains(&gone));
    }

    #[test]
    fn build_omp_args_asks_for_approval_unless_told_otherwise() {
        let options = |mode: Option<&str>| -> OmpStartOptions {
            let mut value = serde_json::json!({ "instanceId": "tab-1", "cwd": "" });
            if let Some(mode) = mode {
                value["approvalMode"] = mode.into();
            }
            serde_json::from_value(value).unwrap()
        };
        let mode_of = |mode: Option<&str>| {
            let args = build_omp_args(&options(mode));
            let at = args.iter().position(|a| a == "--approval-mode").unwrap();
            args[at + 1].clone()
        };
        assert_eq!(mode_of(None), "always-ask");
        assert_eq!(mode_of(Some("not-a-mode")), "always-ask");
        assert_eq!(mode_of(Some("write")), "write");
        assert_eq!(mode_of(Some("yolo")), "yolo");
    }

    #[tokio::test]
    async fn live_omp_rpc_ui_end_to_end_roundtrip() {
        let Some(binary) = resolve_omp_binary(None) else {
            // Skip gracefully on CI machines without `omp` installed
            return;
        };
        let tmp = std::env::temp_dir();
        let mut cmd = Command::new(&binary);
        cmd.args(["--mode", "rpc-ui", "--no-extensions", "--no-session", "--cwd"])
            .arg(&tmp)
            .env("PATH", user_env::child_path())
            .env("ANTHROPIC_API_KEY", "sk-ant-sangi-backend-test")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        let mut child = cmd.spawn().expect("failed to spawn real omp binary");
        let mut stdin = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let mut reader = BufReader::new(stdout).lines();

        // 1. Wait for `ready` handshake from real `omp`
        let mut saw_ready = false;
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(40);
        while tokio::time::Instant::now() < deadline {
            match tokio::time::timeout(std::time::Duration::from_secs(30), reader.next_line()).await {
                Ok(Ok(Some(line))) => {
                    if let Ok(val) = serde_json::from_str::<Value>(line.trim()) {
                        if val.get("type").and_then(|v| v.as_str()) == Some("ready") {
                            saw_ready = true;
                            break;
                        }
                    }
                }
                _ => break,
            }
        }
        assert!(saw_ready, "Expected `ready` event from real omp --mode rpc-ui");

        // 2. Send core Sangi RPC commands and assert real responses
        let commands = [
            serde_json::json!({"id": "t_state", "type": "get_state"}),
            serde_json::json!({"id": "t_models", "type": "get_available_models"}),
            serde_json::json!({"id": "t_stats", "type": "get_session_stats"}),
            serde_json::json!({"id": "t_name", "type": "set_session_name", "name": "Sangi Live Test"}),
            serde_json::json!({"id": "t_bash", "type": "bash", "command": "echo SANGI_OMP_BACKEND_OK"}),
        ];
        for c in &commands {
            let line = format!("{}\n", c);
            stdin.write_all(line.as_bytes()).await.unwrap();
        }
        stdin.flush().await.unwrap();

        let mut responses: HashMap<String, Value> = HashMap::new();
        let resp_deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(40);
        while responses.len() < commands.len() && tokio::time::Instant::now() < resp_deadline {
            match tokio::time::timeout(std::time::Duration::from_secs(30), reader.next_line()).await {
                Ok(Ok(Some(line))) => {
                    if let Ok(val) = serde_json::from_str::<Value>(line.trim()) {
                        if val.get("type").and_then(|v| v.as_str()) == Some("response") {
                            if let Some(id) = val.get("id").and_then(|v| v.as_str()) {
                                responses.insert(id.to_string(), val);
                            }
                        }
                    }
                }
                _ => break,
            }
        }

        let _ = child.kill().await;
        let _ = child.wait().await;

        assert_eq!(responses.get("t_state").and_then(|v| v.get("success")).and_then(|v| v.as_bool()), Some(true));
        assert_eq!(responses.get("t_models").and_then(|v| v.get("success")).and_then(|v| v.as_bool()), Some(true));
        assert!(
            responses
                .get("t_models")
                .and_then(|v| v.get("data"))
                .and_then(|v| v.get("models"))
                .and_then(|v| v.as_array())
                .map(|a| !a.is_empty())
                .unwrap_or(false),
            "Expected non-empty model list from real omp"
        );
        assert_eq!(responses.get("t_stats").and_then(|v| v.get("success")).and_then(|v| v.as_bool()), Some(true));
        assert_eq!(responses.get("t_name").and_then(|v| v.get("success")).and_then(|v| v.as_bool()), Some(true));
        assert_eq!(responses.get("t_bash").and_then(|v| v.get("success")).and_then(|v| v.as_bool()), Some(true));
        let bash_out = responses
            .get("t_bash")
            .and_then(|v| v.get("data"))
            .and_then(|v| v.get("output"))
            .and_then(|v| v.as_str())
            .unwrap_or("");
        assert!(bash_out.contains("SANGI_OMP_BACKEND_OK"), "Unexpected bash output: {}", bash_out);
    }

    #[test]
    fn semver_compatibility_handles_cli_output_and_older_versions() {
        assert_eq!(parse_semver_triplet("omp v19.4.11"), Some((19, 4, 11)));
        assert_eq!(parse_semver_triplet("19.0.0-canary.2"), Some((19, 0, 0)));
        assert_eq!(parse_semver_triplet("custom-dev-build"), None);

        assert!(is_omp_version_compatible("omp v19.4.11", "19.0.0"));
        assert!(is_omp_version_compatible("omp v20.0.0", "19.0.0"));
        assert!(!is_omp_version_compatible("omp v18.9.5", "19.0.0"));
        // Unparseable custom dev builds should not block startup
        assert!(is_omp_version_compatible("custom-dev-build", "19.0.0"));
    }

    #[test]
    fn build_omp_install_command_uses_official_cross_platform_installer() {
        let (prog, args) = build_omp_install_command(None);
        let joined = args.join(" ");
        assert!(!prog.is_empty());
        assert!(joined.contains("https://omp.sh/install"));

        let (_prog_p, args_pinned) = build_omp_install_command(Some("19.4.11"));
        let joined_pinned = args_pinned.join(" ");
        assert!(joined_pinned.contains("v19.4.11"));
    }
}
