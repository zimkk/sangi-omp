//! What the user's own shell sets: the PATH of nvm or volta, API keys, proxies. An app opened from
//! the Dock or a menu starts without any of it, so it is asked for once and given to what we start.
//!
//! The values can be secrets. They are never logged, saved or shown, only passed on.

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

pub type Vars = BTreeMap<String, String>;

const PRINT_FLAG: &str = "--sangi-print-env";
/// Tells the worker that the desktop was started from a terminal, which it cannot see itself.
#[cfg_attr(all(windows, test), allow(dead_code))]
pub const FROM_TERMINAL: &str = "--sangi-from-terminal";
/// A shell that loads a slow version manager can take this long the first time.
const PATIENCE: Duration = Duration::from_secs(10);
/// One that waits for something else is ended after this.
#[cfg(unix)]
const LIMIT: Duration = Duration::from_secs(60);

struct Capture {
    asked: Option<Instant>,
    running: bool,
    /// The desktop has said what is set, which counts more than what the worker finds out.
    given: bool,
    vars: Option<Arc<Vars>>,
}

impl Capture {
    const NEW: Self = Self { asked: None, running: false, given: false, vars: None };

    /// All who wait share one deadline, so that a shell which hangs holds things up only once.
    fn patience(&self) -> Duration {
        self.asked.map_or(Duration::ZERO, |at| PATIENCE.saturating_sub(at.elapsed()))
    }

    fn answered(&mut self, vars: Option<Vars>) {
        self.running = false;
        if let Some(vars) = vars.filter(|_| !self.given) {
            self.vars = Some(Arc::new(vars));
        }
    }

    fn adopt(&mut self, vars: Vars) {
        if !vars.is_empty() {
            self.given = true;
            self.vars = Some(Arc::new(vars));
        }
    }
}

static CAPTURE: Mutex<Capture> = Mutex::new(Capture::NEW);
static CAPTURED: Condvar = Condvar::new();

/// Those of the shell that asks, which mean nothing to another program.
#[cfg(any(unix, test))]
fn belongs_to_shell(name: &str) -> bool {
    const NAMES: [&str; 9] = [
        "PWD",
        "OLDPWD",
        "SHLVL",
        "_",
        "SECURITYSESSIONID",
        "SANGI_RESOLVING_ENVIRONMENT",
        "DISABLE_AUTO_UPDATE",
        "CLAUDECODE",
        "COLUMNS",
    ];
    const STARTS: [&str; 4] = ["TERM", "SHELL_SESSION", "__CF", "XPC_"];
    NAMES.contains(&name) || STARTS.iter().any(|start| name.starts_with(start))
}

#[cfg(any(unix, test))]
fn worth_passing_on(mut vars: Vars) -> Vars {
    // Claude Code marks what it starts with these. Otherwise they are the user's own settings.
    let marked = vars.contains_key("CLAUDECODE");
    vars.retain(|name, _| !belongs_to_shell(name) && !(marked && name.starts_with("CLAUDE_CODE_")));
    vars
}

fn own() -> Vars {
    std::env::vars_os()
        .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)))
        .collect()
}

/// Whether what is set here is what the user has in the terminal that started Sangi.
#[cfg_attr(all(windows, test), allow(dead_code))]
pub fn from_terminal() -> bool {
    use std::io::IsTerminal;
    std::io::stdin().is_terminal() || std::env::args_os().any(|arg| arg == FROM_TERMINAL)
}

/// The user's shell starts Sangi itself to say what it set, as shells differ in how they print it.
/// Returns whether this is such a start.
pub fn print_if_asked() -> bool {
    let mut args = std::env::args().skip(1);
    if args.next().as_deref() != Some(PRINT_FLAG) {
        return false;
    }
    if let Some(marker) = args.next() {
        println!("\n{marker}{}", serde_json::to_string(&own()).unwrap_or_default());
    }
    true
}

/// Startup files print text of their own, so only the marked line counts.
#[cfg(any(unix, test))]
fn read_answer(line: &str, marker: &str) -> Option<Vars> {
    serde_json::from_str(line.strip_prefix(marker)?.trim()).ok().map(worth_passing_on)
}

#[cfg(unix)]
fn ask_shell(shell: &std::path::Path, program: &str, limit: Duration) -> Option<Vars> {
    use std::io::BufRead;
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok()?.as_nanos();
    let marker = format!("__SANGI_{}_{nanos}__", std::process::id());
    let program = program.replace('\'', r"'\''");
    let mut child = std::process::Command::new(shell)
        .args(["-ilc", &format!("'{program}' {PRINT_FLAG} {marker}")])
        .env("SANGI_RESOLVING_ENVIRONMENT", "1")
        // Oh My Zsh would ask whether it may update itself
        .env("DISABLE_AUTO_UPDATE", "true")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .spawn()
        .ok()?;
    let output = child.stdout.take()?;
    let (found, answer) = std::sync::mpsc::channel();
    // What a startup file left running can hold the output open, so its end is not waited for
    std::thread::spawn(move || {
        let mut lines = std::io::BufReader::new(output).split(b'\n').map_while(Result::ok);
        let _ = found.send(lines.find_map(|line| read_answer(&String::from_utf8_lossy(&line), &marker)));
    });
    let vars = answer.recv_timeout(limit).ok().flatten();
    let _ = child.kill();
    let _ = child.wait();
    vars
}

#[cfg(unix)]
fn shells() -> Vec<PathBuf> {
    let mut all: Vec<PathBuf> = Vec::new();
    let known = std::env::var_os("SHELL").filter(|s| !s.is_empty()).map(PathBuf::from);
    all.extend(known.or_else(account_shell));
    if cfg!(target_os = "macos") {
        all.push("/bin/zsh".into());
    }
    all.dedup();
    all
}

/// The shell of the user's account, for when nothing says which it is.
#[cfg(unix)]
fn account_shell() -> Option<PathBuf> {
    // SAFETY: the record is read before anything else asks for one, and is not kept.
    let shell = unsafe {
        let record = libc::getpwuid(libc::getuid());
        if record.is_null() || (*record).pw_shell.is_null() {
            return None;
        }
        std::ffi::CStr::from_ptr((*record).pw_shell).to_str().ok()?.to_string()
    };
    (!shell.is_empty()).then(|| shell.into())
}

fn capture() -> Option<Vars> {
    #[cfg(unix)]
    {
        if cfg!(test) {
            return None;
        }
        if from_terminal() {
            return Some(worth_passing_on(own()));
        }
        let program = std::env::current_exe().ok()?;
        let program = program.to_str()?;
        shells().iter().find_map(|shell| ask_shell(shell, program, LIMIT))
    }
    #[cfg(not(unix))]
    None
}

fn state() -> std::sync::MutexGuard<'static, Capture> {
    CAPTURE.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Asks the shell, without waiting for it. A late answer still counts.
fn ask(again: bool) {
    let mut now = state();
    if now.running || (now.asked.is_some() && !again) {
        return;
    }
    (now.asked, now.running) = (Some(Instant::now()), true);
    drop(now);
    std::thread::spawn(|| {
        let vars = capture();
        state().answered(vars);
        CAPTURED.notify_all();
    });
}

/// Begins to ask the shell, so that the answer is there when it is needed.
pub fn start() {
    ask(false);
}

/// Waits until the shell has answered, some seconds at most.
pub fn wait() {
    ask(false);
    let now = state();
    let patience = now.patience();
    let _ = CAPTURED.wait_timeout_while(now, patience, |now| now.running);
}

/// See [`wait`].
pub async fn ready() {
    let _ = tokio::task::spawn_blocking(wait).await;
}

/// Asks the shell once more, for a key that was added to its files since.
pub async fn refresh() {
    ask(true);
    ready().await;
}

/// What the shell set, or nothing when that is not known.
pub fn captured() -> Arc<Vars> {
    state().vars.clone().unwrap_or_default()
}

/// A variable as what we start would see it. Empty ones count as not set.
pub fn get(name: &str) -> Option<OsString> {
    let known = state().vars.as_ref().and_then(|vars| vars.get(name).map(OsString::from));
    known.or_else(|| std::env::var_os(name)).filter(|value| !value.is_empty())
}

fn joined(groups: [Vec<PathBuf>; 3]) -> String {
    let mut parts: Vec<PathBuf> = Vec::new();
    for dir in groups.into_iter().flatten() {
        if !dir.as_os_str().is_empty() && !parts.contains(&dir) {
            parts.push(dir);
        }
    }
    std::env::join_paths(parts)
        .map(|os| os.to_string_lossy().to_string())
        .unwrap_or_default()
}

fn folders(path: Option<OsString>) -> Vec<PathBuf> {
    path.map(|p| std::env::split_paths(&p).collect()).unwrap_or_default()
}

/// Folders in which people's tools usually are, whether or not the PATH has them.
fn usual_folders() -> Vec<PathBuf> {
    let mut parts: Vec<PathBuf> = Vec::new();
    if let Some(home) = dirs::home_dir() {
        for dir in [".local/bin", ".bun/bin", ".cargo/bin", ".npm-global/bin"] {
            parts.push(home.join(PathBuf::from_iter(dir.split('/'))));
        }
        if cfg!(windows) {
            parts.extend(dirs::data_local_dir().map(|dir| dir.join("omp")));
            parts.push(home.join(".omp").join("bin"));
        }
    }
    if cfg!(target_os = "macos") {
        parts.extend(["/opt/homebrew/bin", "/opt/homebrew/sbin"].map(PathBuf::from));
    }
    if cfg!(unix) {
        parts.push("/usr/local/bin".into());
    }
    if cfg!(target_os = "linux") {
        parts.push("/usr/bin".into());
    }
    parts
}

fn login_folders() -> Vec<PathBuf> {
    folders(captured().get("PATH").map(OsString::from))
}

/// Where we look for programs: first where their installers put them.
pub fn search_path() -> String {
    joined([usual_folders(), folders(std::env::var_os("PATH")), login_folders()])
}

/// The PATH of what we start: the user's own order first, so that `node` is the one they chose.
pub fn child_path() -> String {
    joined([login_folders(), usual_folders(), folders(std::env::var_os("PATH"))])
}

/// Everything that has to be set for a program so that it runs as it would in the user's terminal.
/// Settings of the user for a session belong after these.
pub fn for_child() -> Vec<(String, OsString)> {
    let mut vars: Vec<(String, OsString)> = captured()
        .iter()
        .filter(|(name, _)| *name != "PATH")
        .map(|(name, value)| (name.clone(), value.into()))
        .collect();
    vars.push(("PATH".to_string(), child_path().into()));
    // Without one, macOS takes text for ASCII, and what an agent copies or prints is garbled
    if cfg!(target_os = "macos") && ["LC_ALL", "LC_CTYPE", "LANG"].iter().all(|n| get(n).is_none()) {
        vars.push(("LANG".to_string(), "en_US.UTF-8".into()));
    }
    vars
}

pub fn apply(cmd: &mut tokio::process::Command) {
    cmd.envs(for_child());
}

/// Takes over what the desktop knows. The worker lives on for days, with what was set at its start.
pub fn adopt(vars: Vars) {
    state().adopt(vars);
}

/// What the desktop gives to its worker with each session. On Windows programs get what is set
/// when they start, so there it is only those that name a key or an address of a provider.
pub fn to_share(names: impl Iterator<Item = &'static str>) -> Vars {
    if cfg!(unix) {
        return captured().as_ref().clone();
    }
    names
        .filter_map(|name| Some((name.to_string(), get(name)?.into_string().ok()?)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_marked_line_counts() {
        let vars = Vars::from([
            ("ZAI_API_KEY".into(), "a\nb".into()),
            ("PWD".into(), "/".into()),
            ("TERM_PROGRAM".into(), "x".into()),
        ]);
        let line = format!("__M__{}", serde_json::to_string(&vars).unwrap());
        let read = read_answer(&line, "__M__").unwrap();
        assert_eq!(read.into_iter().collect::<Vec<_>>(), [("ZAI_API_KEY".to_string(), "a\nb".to_string())]);
        assert!(read_answer("Welcome back", "__M__").is_none());
        assert!(read_answer("__M__nonsense", "__M__").is_none());
    }

    #[test]
    fn the_users_settings_for_claude_are_kept() {
        let kept = |names: &[&str]| -> Vec<String> {
            worth_passing_on(names.iter().map(|n| (n.to_string(), "1".to_string())).collect()).into_keys().collect()
        };
        assert_eq!(kept(&["CLAUDE_CODE_USE_FOUNDRY", "TERM"]), ["CLAUDE_CODE_USE_FOUNDRY"]);
        assert_eq!(kept(&["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "ZAI_API_KEY"]), ["ZAI_API_KEY"]);
    }

    #[test]
    fn a_shell_that_hangs_is_waited_for_once() {
        let mut now = Capture { asked: Some(Instant::now()), running: true, ..Capture::NEW };
        assert!(now.patience() > PATIENCE / 2);
        now.asked = Instant::now().checked_sub(PATIENCE);
        assert_eq!(now.patience(), Duration::ZERO);
    }

    #[test]
    fn what_the_desktop_gives_counts_more() {
        let vars = |value: &str| Vars::from([("ZAI_API_KEY".to_string(), value.to_string())]);
        let value = |now: &Capture| now.vars.as_ref().map(|vars| vars["ZAI_API_KEY"].clone());
        let mut now = Capture { running: true, ..Capture::NEW };
        now.adopt(Vars::new());
        now.answered(Some(vars("own")));
        assert_eq!(value(&now).as_deref(), Some("own"));
        now.adopt(vars("given"));
        now.answered(Some(vars("own")));
        assert_eq!(value(&now).as_deref(), Some("given"));
    }

    #[test]
    fn joins_paths_in_order_and_once() {
        let dirs = |all: &[&str]| all.iter().map(PathBuf::from).collect::<Vec<_>>();
        let path = joined([dirs(&["n", "u"]), dirs(&["b", "", "n"]), dirs(&["u", "s"])]);
        let parts: Vec<_> = std::env::split_paths(&path).collect();
        assert_eq!(parts, dirs(&["n", "u", "b", "s"]));
    }

    #[test]
    fn searches_the_usual_places_without_duplicates() {
        let path = search_path();
        let parts: Vec<_> = std::env::split_paths(&path).collect();
        let home = dirs::home_dir().unwrap();
        assert_eq!(parts[0], home.join(".local").join("bin"));
        let mut seen = parts.clone();
        seen.sort();
        seen.dedup();
        assert_eq!(seen.len(), parts.len());
    }

    /// A stand-in for the user's shell, which talks a little first and then sets a key.
    #[cfg(unix)]
    #[test]
    fn asks_the_shell_what_it_sets() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("sangi env {}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let write = |name: &str, text: &str| {
            let file = dir.join(name);
            std::fs::write(&file, text).unwrap();
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
            file
        };
        let program = write(
            "it's sangi",
            "#!/bin/sh\nprintf '%s{\"ZAI_API_KEY\":\"%s\",\"PWD\":\"/\"}\\n' \"$2\" \"$ZAI_API_KEY\"\n",
        );
        let shell = write(
            "shell",
            "#!/bin/sh\necho Welcome\nsleep 30 &\nexport ZAI_API_KEY=k\neval \"$2\"\n",
        );
        let began = Instant::now();
        let vars = ask_shell(&shell, program.to_str().unwrap(), LIMIT).unwrap();
        assert!(began.elapsed() < Duration::from_secs(10));
        assert_eq!(vars.get("ZAI_API_KEY").map(String::as_str), Some("k"));
        assert!(!vars.contains_key("PWD"));

        let hung = write("hung", "#!/bin/sh\nsleep 30\n");
        assert!(ask_shell(&hung, program.to_str().unwrap(), Duration::from_millis(200)).is_none());
        assert!(began.elapsed() < Duration::from_secs(10));
        let _ = std::fs::remove_dir_all(dir);
    }
}
