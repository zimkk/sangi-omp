//! Agents that run in a provider's own program (`agy`, `claude`, `codex`) instead of omp.
//! The program is started as it is and uses its own sign-in, which is never read here. The
//! frontend speaks each program's protocol; this side only moves lines back and forth.
use crate::omp::augmented_path;
use crate::providers::find_cli_on_path;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, Command};
use tokio::sync::Mutex;

/// Long enough for a slow network, short enough not to look stuck.
const PROBE_TIMEOUT: Duration = Duration::from_secs(20);
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Program {
    Agy,
    Claude,
    Codex,
}

impl Program {
    fn name(self) -> &'static str {
        match self {
            Program::Agy => "agy",
            Program::Claude => "claude",
            Program::Codex => "codex",
        }
    }

    /// Where its installer puts it when it is not on the PATH.
    fn usual_dirs(self) -> &'static [&'static str] {
        match self {
            Program::Agy => &[".gemini/bin", ".local/bin"],
            Program::Claude => &[".local/bin", ".claude/local"],
            Program::Codex => &[".local/bin", ".codex/bin"],
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct ProgramModel {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgramStatus {
    pub kind: Program,
    pub installed: bool,
    pub signed_in: bool,
    /// Only `agy` can list them without starting a session.
    pub models: Vec<ProgramModel>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAgentOptions {
    /// "tab/agent/number"
    pub run_id: String,
    pub kind: Program,
    pub cwd: String,
    #[serde(default)]
    pub add_dirs: Vec<String>,
    /// The rest is for `claude`, which takes it as arguments. The others are told later.
    pub model: Option<String>,
    pub effort: Option<String>,
    pub permission_mode: Option<String>,
    #[serde(default)]
    pub read_only: bool,
    pub resume: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct LocalAgentEvent {
    run_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    stderr: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    exit: Option<i32>,
}

/// The OpenAI desktop app brings the `codex` program along, in a folder named after its version.
#[cfg(windows)]
fn codex_of_desktop_app() -> Option<PathBuf> {
    const PACKAGES: &str = r"HKCU\Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages";
    use std::os::windows::process::CommandExt;
    let output = std::process::Command::new("reg")
        .args(["query", PACKAGES, "/s", "/f", "OpenAI.Codex_", "/d", "/v", "PackageRootFolder"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    let listing = String::from_utf8_lossy(&output.stdout);
    let folders = listing.lines().filter_map(|l| l.split_once("REG_SZ")).map(|(_, dir)| dir.trim());
    folders.map(|dir| Path::new(dir).join(r"app\resources\codex.exe")).rfind(|p| p.is_file())
}

pub fn find_program(kind: Program) -> Option<PathBuf> {
    if let Some(path) = find_cli_on_path(kind.name()) {
        return Some(path.into());
    }
    let home = dirs::home_dir()?;
    let file = format!("{}{}", kind.name(), std::env::consts::EXE_SUFFIX);
    let usual = kind.usual_dirs().iter().map(|dir| home.join(dir).join(&file)).find(|p| p.is_file());
    #[cfg(windows)]
    if usual.is_none() && kind == Program::Codex {
        return codex_of_desktop_app();
    }
    usual
}

/// The programs installed here. Quick, unlike asking each whether it is signed in.
pub fn installed() -> Vec<Program> {
    crate::omp::login_path();
    [Program::Agy, Program::Claude, Program::Codex]
        .into_iter()
        .filter(|kind| find_program(*kind).is_some())
        .collect()
}

fn command(binary: &Path) -> Command {
    let mut cmd = Command::new(binary);
    cmd.env("PATH", augmented_path()).kill_on_drop(true);
    // The app was started from a Claude Code terminal, which marks everything it starts. Without
    // that mark these are the user's own settings, such as the way to sign in.
    if std::env::var_os("CLAUDECODE").is_some() {
        for (key, _) in std::env::vars_os() {
            let name = key.to_string_lossy();
            if name == "CLAUDECODE" || name.starts_with("CLAUDE_CODE_") {
                cmd.env_remove(&key);
            }
        }
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    // Its own group, so that what it runs can be stopped with it
    #[cfg(unix)]
    cmd.process_group(0);
    cmd
}

/// Everything a process has started, from a list of "pid parent" lines.
#[cfg(any(unix, test))]
fn descendants(listing: &str, root: u32) -> Vec<u32> {
    let pairs: Vec<(u32, u32)> = listing
        .lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            Some((fields.next()?.parse().ok()?, fields.next()?.parse().ok()?))
        })
        .collect();
    let mut found = vec![root];
    let mut at = 0;
    while at < found.len() {
        for (pid, parent) in &pairs {
            if *parent == found[at] && !found.contains(pid) {
                found.push(*pid);
            }
        }
        at += 1;
    }
    found.split_off(1)
}

/// Ends a program together with the commands it is running.
async fn kill_tree(pid: u32) {
    #[cfg(windows)]
    let mut cmd = Command::new("taskkill");
    #[cfg(windows)]
    cmd.args(["/T", "/F", "/PID", &pid.to_string()]).creation_flags(CREATE_NO_WINDOW);
    #[cfg(unix)]
    let mut cmd = Command::new("kill");
    #[cfg(unix)]
    {
        cmd.args(["-KILL", "--", &format!("-{pid}")]);
        // Commands can have a group of their own, which the one of the program does not reach
        let list = Command::new("ps")
            .args(["-A", "-o", "pid=,ppid="])
            .stdin(Stdio::null())
            .kill_on_drop(true)
            .output();
        if let Ok(Ok(out)) = tokio::time::timeout(Duration::from_secs(2), list).await {
            for child in descendants(&String::from_utf8_lossy(&out.stdout), pid) {
                cmd.args([child.to_string(), format!("-{child}")]);
            }
        }
    }
    let run = cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
    let _ = tokio::time::timeout(Duration::from_secs(5), run).await;
}

fn parse_models(listing: &str) -> Vec<ProgramModel> {
    listing
        .lines()
        .filter_map(|line| line.split_once('\t'))
        .map(|(id, name)| ProgramModel { id: id.trim().into(), name: name.trim().into() })
        .filter(|m| !m.id.is_empty())
        .collect()
}

/// Whether a program is installed and signed in, as it says itself.
pub async fn status(kind: Program) -> ProgramStatus {
    let Some(path) = find_program(kind) else {
        return ProgramStatus { kind, installed: false, signed_in: false, models: Vec::new() };
    };
    let args: &[&str] = match kind {
        Program::Agy => &["models"],
        Program::Claude => &["auth", "status"],
        Program::Codex => &["login", "status"],
    };
    let run = command(&path).args(args).stdin(Stdio::null()).output();
    let output = tokio::time::timeout(PROBE_TIMEOUT, run).await.ok().and_then(Result::ok);
    let ok = output.as_ref().is_some_and(|o| o.status.success());
    let models = match (&output, kind) {
        (Some(o), Program::Agy) => parse_models(&String::from_utf8_lossy(&o.stdout)),
        _ => Vec::new(),
    };
    ProgramStatus {
        kind,
        installed: true,
        signed_in: ok && (kind != Program::Agy || !models.is_empty()),
        models,
    }
}

fn pair(flag: &str, value: &str) -> [String; 2] {
    [flag.to_string(), value.to_string()]
}

fn build_args(opts: &LocalAgentOptions) -> Vec<String> {
    let mut args: Vec<String> = Vec::new();
    let dirs = opts.add_dirs.iter().filter(|dir| Path::new(dir).is_dir());
    match opts.kind {
        Program::Codex => args.push("app-server".into()),
        Program::Agy => {
            args.push("acp".into());
            for dir in dirs {
                args.extend(pair("--add-dir", dir));
            }
        }
        Program::Claude => {
            args.extend(pair("--input-format", "stream-json"));
            args.extend(pair("--output-format", "stream-json"));
            // Accepting edits includes commands such as `mv` and `rm`
            let mode = match opts.permission_mode.as_deref() {
                Some("acceptEdits") if opts.read_only => Some("default"),
                mode => mode,
            };
            for (flag, value) in [
                ("--model", opts.model.as_deref()),
                ("--effort", opts.effort.as_deref()),
                ("--permission-mode", mode),
                ("--resume", opts.resume.as_deref()),
            ] {
                if let Some(value) = value.filter(|v| !v.trim().is_empty()) {
                    args.extend(pair(flag, value));
                }
            }
            if opts.read_only {
                args.extend(pair("--disallowedTools", "Edit,Write,NotebookEdit"));
            }
            for dir in dirs {
                args.extend(pair("--add-dir", dir));
            }
            args.extend(
                ["-p", "--verbose", "--include-partial-messages", "--replay-user-messages"]
                    .map(String::from),
            );
        }
    }
    args
}

/// Windows runs scripts, as npm installs them, in `cmd`, which goes to C:\Windows instead of a
/// network folder. The others are told their folder once they run.
fn loses_folder(kind: Program, binary: &Path, cwd: &str) -> bool {
    let script = binary
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("cmd") || e.eq_ignore_ascii_case("bat"));
    cfg!(windows)
        && kind == Program::Claude
        && script
        && (cwd.starts_with(r"\\") || cwd.starts_with("//"))
}

struct Running {
    stdin: Arc<Mutex<ChildStdin>>,
    child: Arc<Mutex<Child>>,
    pid: Option<u32>,
}

#[derive(Default)]
pub struct LocalAgents {
    running: Arc<Mutex<HashMap<String, Running>>>,
}

impl LocalAgents {
    pub async fn start(&self, app: AppHandle, opts: LocalAgentOptions) -> Result<(), String> {
        let name = opts.kind.name();
        if !Path::new(&opts.cwd).is_dir() {
            return Err(format!("This session's folder no longer exists: {}", opts.cwd));
        }
        let binary = find_program(opts.kind)
            .ok_or_else(|| format!("Could not find the `{name}` program on this computer."))?;
        if loses_folder(opts.kind, &binary, &opts.cwd) {
            return Err("Claude Code installed with npm cannot work in a network folder. Give the folder a drive letter, or install Claude Code with its own installer.".into());
        }
        let mut child = command(&binary)
            .args(build_args(&opts))
            .current_dir(&opts.cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Could not start {}: {e}", binary.display()))?;
        let missing = || format!("Could not connect to `{name}`.");
        let stdin = child.stdin.take().ok_or_else(missing)?;
        let stdout = child.stdout.take().ok_or_else(missing)?;
        let stderr = child.stderr.take().ok_or_else(missing)?;
        let pid = child.id();
        let child = Arc::new(Mutex::new(child));
        self.running.lock().await.insert(
            opts.run_id.clone(),
            Running { stdin: Arc::new(Mutex::new(stdin)), child: child.clone(), pid },
        );

        let emit = move |app: &AppHandle, event: LocalAgentEvent| {
            let _ = app.emit("local-agent-event", event);
        };
        let blank = LocalAgentEvent { run_id: opts.run_id.clone(), message: None, stderr: None, exit: None };

        let (app_err, blank_err) = (app.clone(), blank.clone());
        let stderr_done = tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                emit(&app_err, LocalAgentEvent { stderr: Some(line), ..blank_err.clone() });
            }
        });

        let running = self.running.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(stdout).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let line = line.trim();
                if line.is_empty() {
                    continue;
                }
                emit(&app, match serde_json::from_str(line) {
                    Ok(message) => LocalAgentEvent { message: Some(message), ..blank.clone() },
                    Err(_) => LocalAgentEvent { stderr: Some(line.to_string()), ..blank.clone() },
                });
            }
            let code = child.lock().await.wait().await.ok().and_then(|s| s.code()).unwrap_or(-1);
            let _ = tokio::time::timeout(crate::omp::LAST_WORDS_WAIT, stderr_done).await;
            // One that was stopped on purpose is no longer listed
            if running.lock().await.remove(&blank.run_id).is_some() {
                emit(&app, LocalAgentEvent { exit: Some(code), ..blank });
            }
        });
        Ok(())
    }

    pub async fn send(&self, run_id: &str, message: Value) -> Result<(), String> {
        let stdin = self
            .running
            .lock()
            .await
            .get(run_id)
            .map(|r| r.stdin.clone())
            .ok_or("This agent's program is no longer running.")?;
        let mut stdin = stdin.lock().await;
        stdin.write_all(format!("{message}\n").as_bytes()).await.map_err(|e| e.to_string())?;
        stdin.flush().await.map_err(|e| e.to_string())
    }

    async fn stop_where(&self, matches: impl Fn(&str) -> bool) {
        let stopped: Vec<Running> = {
            let mut running = self.running.lock().await;
            let ids: Vec<String> = running.keys().filter(|id| matches(id)).cloned().collect();
            ids.iter().filter_map(|id| running.remove(id)).collect()
        };
        for run in stopped {
            if let Some(pid) = run.pid {
                kill_tree(pid).await;
            }
            // The reader holds the child only once its output has ended
            if let Ok(mut child) = run.child.try_lock() {
                let _ = child.kill().await;
            }
        }
    }

    pub async fn stop(&self, run_id: &str) {
        self.stop_where(|id| id == run_id).await;
    }

    /// Ends every agent of one session.
    pub async fn stop_session(&self, instance_id: &str) {
        let prefix = format!("{instance_id}/");
        self.stop_where(|id| id.starts_with(&prefix)).await;
    }

    pub async fn stop_all(&self) {
        self.stop_where(|_| true).await;
    }

    pub async fn list(&self) -> Vec<String> {
        self.running.lock().await.keys().cloned().collect()
    }
}

/// Keeps an agent's chat beside those omp keeps, so a resumed session lists it too.
pub fn save_chat(session_file: &str, agent_id: &str, records: &[Value]) -> Result<(), String> {
    let plain = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    if agent_id.is_empty() || !agent_id.chars().all(plain) {
        return Err(format!("Not an agent's name: {agent_id}"));
    }
    let session = Path::new(session_file);
    if session.extension().is_none_or(|e| e != "jsonl") {
        return Err("Not a saved session.".into());
    }
    let dir = session.with_extension("").join("local-agents");
    let write = || -> std::io::Result<()> {
        std::fs::create_dir_all(&dir)?;
        let partial = dir.join(format!("{agent_id}.partial"));
        let mut file = std::io::BufWriter::new(std::fs::File::create(&partial)?);
        for record in records {
            writeln!(file, "{record}")?;
        }
        file.into_inner()?.sync_all()?;
        std::fs::rename(partial, dir.join(format!("{agent_id}.jsonl")))
    };
    write().map_err(|e| format!("Could not save the chat of {agent_id}: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn options(kind: Program) -> LocalAgentOptions {
        serde_json::from_value(json!({
            "runId": "tab/Coder/1", "kind": kind.name(), "cwd": ".", "addDirs": ["no such folder"],
            "model": "claude-haiku-5-5", "effort": " ", "permissionMode": "acceptEdits",
            "readOnly": true, "resume": null
        }))
        .unwrap()
    }

    #[test]
    fn starts_each_program_in_its_documented_mode() {
        assert_eq!(build_args(&options(Program::Agy)), ["acp"]);
        assert_eq!(build_args(&options(Program::Codex)), ["app-server"]);
        let claude = build_args(&options(Program::Claude)).join(" ");
        assert_eq!(
            claude,
            "--input-format stream-json --output-format stream-json --model claude-haiku-5-5 \
             --permission-mode default --disallowedTools Edit,Write,NotebookEdit \
             -p --verbose --include-partial-messages --replay-user-messages"
        );
    }

    #[test]
    #[cfg(windows)]
    fn a_script_is_not_started_in_a_network_folder() {
        let (npm, own) = (Path::new(r"C:\npm\claude.CMD"), Path::new(r"C:\bin\claude.exe"));
        assert!(loses_folder(Program::Claude, npm, r"\\wsl.localhost\Ubuntu\home"));
        assert!(!loses_folder(Program::Claude, npm, r"C:\work"));
        assert!(!loses_folder(Program::Claude, own, r"\\wsl.localhost\Ubuntu\home"));
        assert!(!loses_folder(Program::Codex, npm, r"\\server\share"));
    }

    #[test]
    fn finds_everything_a_program_started() {
        let listing = "    1     0\n   10     1\n   12    11\n   11    10\n   20     1\n  bad line\n   13    10\n";
        let mut found = descendants(listing, 10);
        found.sort_unstable();
        assert_eq!(found, [11, 12, 13]);
        assert!(descendants("", 10).is_empty());
    }

    #[test]
    fn reads_the_model_list() {
        let models = parse_models("Fetching available models...\ngemini-4-neon-high\tGemini Neon (High)\r\n\n");
        assert_eq!(models.len(), 1);
        assert_eq!((models[0].id.as_str(), models[0].name.as_str()), ("gemini-4-neon-high", "Gemini Neon (High)"));
    }

    #[tokio::test]
    async fn stops_what_a_program_started_too() {
        let dir = std::env::temp_dir().join(format!("sangi_tree_{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // One script starts another, which leaves a second file behind unless it is stopped too
        #[cfg(windows)]
        let (file, outer, inner) =
            ("outer.cmd", "@cmd /c .\\inner.cmd\r\n", "@echo x> began\r\n@ping -n 4 127.0.0.1 >nul\r\n@echo x> ended\r\n");
        #[cfg(windows)]
        std::fs::write(dir.join("inner.cmd"), inner).unwrap();
        #[cfg(unix)]
        let (file, outer) = ("outer.sh", "set -m\nsh -c 'echo x > began; sleep 3; echo x > ended' &\nwait\n");
        std::fs::write(dir.join(file), outer).unwrap();
        #[cfg(windows)]
        let mut cmd = command(&dir.join(file));
        #[cfg(unix)]
        let mut cmd = command(Path::new("sh"));
        #[cfg(unix)]
        cmd.arg(file);
        let mut child = cmd.current_dir(&dir).stdout(Stdio::null()).spawn().unwrap();
        for _ in 0..100 {
            if dir.join("began").exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        assert!(dir.join("began").exists());
        kill_tree(child.id().unwrap()).await;
        child.wait().await.unwrap();
        tokio::time::sleep(Duration::from_secs(4)).await;
        assert!(!dir.join("ended").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_saved_chat_is_listed_with_the_session() {
        let root = std::env::temp_dir().join(format!("sangi_local_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let session = root.join("s.jsonl").to_string_lossy().to_string();
        let records = [
            json!({"type": "session_init", "local": {"kind": "agy", "sessionId": "x"}}),
            json!({"type": "message", "message": {"role": "user", "content": "Watch it", "timestamp": 5}}),
        ];
        save_chat(&session, "VideoChecker", &records).unwrap();
        save_chat(&session, "VideoChecker", &records).unwrap();
        let past = crate::past_agents::list(&session);
        assert_eq!(past.len(), 1);
        assert_eq!(past[0].id, "VideoChecker");
        assert_eq!(past[0].local.as_ref().unwrap()["kind"], "agy");
        assert!(save_chat(&session, "../x", &records).is_err());
        assert!(save_chat("s.txt", "A", &records).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}
