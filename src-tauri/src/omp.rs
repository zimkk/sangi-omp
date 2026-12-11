use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OmpDetectResult {
    pub found: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub error: Option<String>,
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
    pub extra_env: Option<HashMap<String, String>>,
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
    stdin: Arc<Mutex<ChildStdin>>,
    child: Arc<Mutex<Child>>,
    cwd: String,
}

#[derive(Default)]
pub struct OmpManager {
    processes: Mutex<HashMap<String, OmpProcess>>,
}

impl OmpManager {
    pub async fn stop_all(&self) {
        let mut guard = self.processes.lock().await;
        for (_, proc_handle) in guard.drain() {
            let mut child = proc_handle.child.lock().await;
            let _ = child.kill().await;
        }
    }

    pub async fn stop(&self, instance_id: &str) -> Result<(), String> {
        let removed = {
            let mut guard = self.processes.lock().await;
            guard.remove(instance_id)
        };
        if let Some(proc_handle) = removed {
            let mut child = proc_handle.child.lock().await;
            let _ = child.kill().await;
        }
        Ok(())
    }

    pub async fn start(
        &self,
        app: AppHandle,
        opts: OmpStartOptions,
    ) -> Result<OmpDetectResult, String> {
        // Stop any existing process under this instance_id first
        self.stop(&opts.instance_id).await?;

        let binary = resolve_omp_binary(opts.omp_path.as_deref())
            .ok_or_else(|| "Could not locate `omp` binary. Install Oh My Pi or configure its path in Settings.".to_string())?;

        let mut cmd = Command::new(&binary);
        cmd.arg("--mode").arg("rpc-ui");

        let cwd_path = PathBuf::from(&opts.cwd);
        if cwd_path.exists() {
            cmd.arg("--cwd").arg(&opts.cwd);
            cmd.current_dir(&cwd_path);
        }

        if let Some(resume) = opts.resume.as_deref().filter(|s| !s.trim().is_empty()) {
            cmd.arg("--resume").arg(resume);
        }
        if let Some(model) = opts.model.as_deref().filter(|s| !s.trim().is_empty()) {
            cmd.arg("--model").arg(model);
        }
        if let Some(smol) = opts.smol.as_deref().filter(|s| !s.trim().is_empty()) {
            cmd.arg("--smol").arg(smol);
        }
        if let Some(slow) = opts.slow.as_deref().filter(|s| !s.trim().is_empty()) {
            cmd.arg("--slow").arg(slow);
        }
        if let Some(plan) = opts.plan.as_deref().filter(|s| !s.trim().is_empty()) {
            cmd.arg("--plan").arg(plan);
        }
        if let Some(preset) = opts.preset.as_deref().filter(|s| !s.trim().is_empty()) {
            cmd.arg("--preset").arg(preset);
        }
        if let Some(thinking) = opts.thinking.as_deref().filter(|s| !s.trim().is_empty()) {
            cmd.arg("--thinking").arg(thinking);
        }
        if opts.no_lsp.unwrap_or(false) {
            cmd.arg("--no-lsp");
        }
        if opts.no_pty.unwrap_or(false) {
            cmd.arg("--no-pty");
        }
        if opts.offline.unwrap_or(false) {
            cmd.arg("--offline");
        }
        if let Some(profile) = opts.profile.as_deref().filter(|s| !s.trim().is_empty()) {
            cmd.arg("--profile").arg(profile);
        }
        if let Some(import_from) = opts.import_from.as_deref() {
            match import_from {
                "claude" => {
                    cmd.arg("--from-claude");
                }
                "codex" => {
                    cmd.arg("--from-codex");
                }
                "agy" => {
                    cmd.arg("--from-agy");
                }
                _ => {}
            }
        }

        // Augment PATH so GUI launches on macOS/Linux still see Homebrew, ~/.local/bin, etc.
        cmd.env("PATH", augmented_path());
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

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn omp ({}): {}", binary.display(), e))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Failed to attach stdin to omp process".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to attach stdout to omp process".to_string())?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| "Failed to attach stderr to omp process".to_string())?;

        let child_arc = Arc::new(Mutex::new(child));
        let stdin_arc = Arc::new(Mutex::new(stdin));

        {
            let mut guard = self.processes.lock().await;
            guard.insert(
                opts.instance_id.clone(),
                OmpProcess {
                    stdin: stdin_arc,
                    child: child_arc.clone(),
                    cwd: opts.cwd.clone(),
                },
            );
        }

        // Spawn stdout NDJSON reader with chunk reassembly support
        let app_stdout = app.clone();
        let instance_stdout = opts.instance_id.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(stdout).lines();
            let mut chunk_buffers: HashMap<String, Vec<Option<String>>> = HashMap::new();

            while let Ok(Some(line)) = reader.next_line().await {
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    continue;
                }
                match serde_json::from_str::<Value>(trimmed) {
                    Ok(val) => {
                        // Support omp protocol chunked frames if encountered
                        if val.get("type").and_then(|v| v.as_str()) == Some("frame_chunk") {
                            if let (Some(fid), Some(idx), Some(total), Some(data)) = (
                                val.get("frameId").and_then(|v| v.as_str()),
                                val.get("index").and_then(|v| v.as_u64()),
                                val.get("total").and_then(|v| v.as_u64()),
                                val.get("data").and_then(|v| v.as_str()),
                            ) {
                                let entry = chunk_buffers
                                    .entry(fid.to_string())
                                    .or_insert_with(|| vec![None; total as usize]);
                                if (idx as usize) < entry.len() {
                                    entry[idx as usize] = Some(data.to_string());
                                }
                                if entry.iter().all(|c| c.is_some()) {
                                    let assembled: String = entry
                                        .iter()
                                        .filter_map(|c| c.as_deref())
                                        .collect();
                                    chunk_buffers.remove(fid);
                                    if let Ok(full_val) = serde_json::from_str::<Value>(&assembled) {
                                        let _ = app_stdout.emit(
                                            "omp-event",
                                            OmpEventPayload {
                                                instance_id: instance_stdout.clone(),
                                                event: full_val,
                                            },
                                        );
                                    }
                                }
                                continue;
                            }
                        }

                        let _ = app_stdout.emit(
                            "omp-event",
                            OmpEventPayload {
                                instance_id: instance_stdout.clone(),
                                event: val,
                            },
                        );
                    }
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

            let exit_code = {
                let mut child = child_arc.lock().await;
                child.try_wait().ok().flatten().and_then(|s| s.code())
            };
            let _ = app_stdout.emit(
                "omp-exit",
                OmpExitPayload {
                    instance_id: instance_stdout,
                    code: exit_code,
                    reason: "omp stdout closed".to_string(),
                },
            );
        });

        // Spawn stderr reader
        let app_stderr = app;
        let instance_stderr = opts.instance_id.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                let trimmed = line.trim();
                if !trimmed.is_empty() {
                    let _ = app_stderr.emit(
                        "omp-stderr",
                        OmpStderrPayload {
                            instance_id: instance_stderr.clone(),
                            line: trimmed.to_string(),
                        },
                    );
                }
            }
        });

        Ok(OmpDetectResult {
            found: true,
            path: Some(binary.to_string_lossy().to_string()),
            version: probe_omp_version(&binary).await,
            error: None,
        })
    }

    pub async fn send_rpc(&self, instance_id: &str, payload: Value) -> Result<(), String> {
        let stdin_arc = {
            let guard = self.processes.lock().await;
            guard
                .get(instance_id)
                .map(|p| p.stdin.clone())
                .ok_or_else(|| format!("No active omp process for instance `{}`", instance_id))?
        };

        let mut line =
            serde_json::to_string(&payload).map_err(|e| format!("JSON encode error: {}", e))?;
        line.push('\n');

        let mut stdin = stdin_arc.lock().await;
        stdin
            .write_all(line.as_bytes())
            .await
            .map_err(|e| format!("Failed writing to omp stdin: {}", e))?;
        stdin
            .flush()
            .await
            .map_err(|e| format!("Failed flushing omp stdin: {}", e))?;
        Ok(())
    }

    pub async fn list_running(&self) -> Vec<(String, String)> {
        let guard = self.processes.lock().await;
        guard
            .iter()
            .map(|(id, proc_handle)| (id.clone(), proc_handle.cwd.clone()))
            .collect()
    }
}

pub fn augmented_path() -> String {
    let mut parts: Vec<PathBuf> = Vec::new();
    if let Some(home) = dirs::home_dir() {
        parts.push(home.join(".local").join("bin"));
        parts.push(home.join(".bun").join("bin"));
        parts.push(home.join(".cargo").join("bin"));
        parts.push(home.join(".npm-global").join("bin"));
    }
    #[cfg(target_os = "macos")]
    {
        parts.push(PathBuf::from("/opt/homebrew/bin"));
        parts.push(PathBuf::from("/opt/homebrew/sbin"));
        parts.push(PathBuf::from("/usr/local/bin"));
    }
    #[cfg(target_os = "linux")]
    {
        parts.push(PathBuf::from("/usr/local/bin"));
        parts.push(PathBuf::from("/usr/bin"));
    }
    #[cfg(windows)]
    {
        if let Some(local_data) = dirs::data_local_dir() {
            parts.push(local_data.join("omp"));
        }
    }

    if let Some(existing) = std::env::var_os("PATH") {
        for p in std::env::split_paths(&existing) {
            if !parts.contains(&p) {
                parts.push(p);
            }
        }
    }

    std::env::join_paths(parts)
        .map(|os| os.to_string_lossy().to_string())
        .unwrap_or_default()
}

pub fn resolve_omp_binary(custom_path: Option<&str>) -> Option<PathBuf> {
    if let Some(custom) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(custom);
        if p.is_file() {
            return Some(p);
        }
    }

    let bin_name = if cfg!(windows) { "omp.exe" } else { "omp" };
    let search_path = augmented_path();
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
    cmd.arg("--version").env("PATH", augmented_path());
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

pub async fn detect_omp(custom_path: Option<String>) -> OmpDetectResult {
    match resolve_omp_binary(custom_path.as_deref()) {
        Some(path) => {
            let version = probe_omp_version(&path).await;
            OmpDetectResult {
                found: true,
                path: Some(path.to_string_lossy().to_string()),
                version,
                error: None,
            }
        }
        None => OmpDetectResult {
            found: false,
            path: None,
            version: None,
            error: Some(
                "omp binary not found in PATH or ~/.local/bin. Install Oh My Pi or set its path in Settings."
                    .to_string(),
            ),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn augmented_path_includes_standard_local_bin_without_duplicates() {
        let joined = augmented_path();
        let entries: Vec<PathBuf> = std::env::split_paths(&joined).collect();
        assert!(!entries.is_empty());
        if let Some(home) = dirs::home_dir() {
            assert!(entries.contains(&home.join(".local").join("bin")));
            assert!(entries.contains(&home.join(".bun").join("bin")));
        }
        // Verify deduplication
        let mut unique = std::collections::HashSet::new();
        for p in &entries {
            assert!(unique.insert(p.clone()), "Duplicate PATH entry: {:?}", p);
        }
    }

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

    #[tokio::test]
    async fn omp_manager_handles_missing_instance_gracefully() {
        let mgr = OmpManager::default();
        assert!(mgr.list_running().await.is_empty());
        assert!(mgr.stop("non-existent-tab").await.is_ok());

        let err = mgr
            .send_rpc("non-existent-tab", serde_json::json!({"type": "get_state"}))
            .await
            .unwrap_err();
        assert!(err.contains("No active omp process"));
    }
}
