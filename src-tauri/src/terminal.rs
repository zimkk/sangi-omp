use crate::user_env;
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::mpsc::{self, Receiver};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyDataPayload {
    pub pty_id: String,
    pub data: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyExitPayload {
    pub pty_id: String,
    pub exit_code: Option<u32>,
}

struct PtyInstance {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
}

struct Terminal {
    /// Of the shell. On Unix it leads the session that everything started in the terminal belongs to.
    pid: Option<u32>,
    /// Closed once the shell has ended.
    ended: Mutex<Option<Receiver<()>>>,
    pty: Mutex<PtyInstance>,
}

/// Text from a program that is read in pieces, which can end in the middle of a character.
#[derive(Default)]
pub struct Utf8Stream {
    rest: Vec<u8>,
}

impl Utf8Stream {
    /// What can be read so far. The start of a character waits for the rest of it.
    pub fn push(&mut self, bytes: &[u8]) -> String {
        self.rest.extend_from_slice(bytes);
        let mut text = String::new();
        let mut read = 0;
        for chunk in self.rest.utf8_chunks() {
            text.push_str(chunk.valid());
            read += chunk.valid().len();
            let invalid = chunk.invalid();
            let unfinished = read + invalid.len() == self.rest.len()
                && std::str::from_utf8(invalid).is_err_and(|e| e.error_len().is_none());
            if !invalid.is_empty() && !unfinished {
                text.push(char::REPLACEMENT_CHARACTER);
                read += invalid.len();
            }
        }
        self.rest.drain(..read);
        text
    }

    fn finish(self) -> String {
        String::from_utf8_lossy(&self.rest).to_string()
    }
}

/// Lets Backspace in a plain prompt take away a whole character, not one byte of it. Linux
/// terminals start that way, those of macOS do not.
#[cfg(unix)]
fn edit_as_utf8(master: &dyn MasterPty) {
    let Some(fd) = master.as_raw_fd() else { return };
    // SAFETY: the terminal is open, and its settings are only written once they have been read.
    unsafe {
        let mut settings: libc::termios = std::mem::zeroed();
        if libc::tcgetattr(fd, &mut settings) == 0 {
            settings.c_iflag |= libc::IUTF8;
            libc::tcsetattr(fd, libc::TCSANOW, &settings);
        }
    }
}

#[derive(Default)]
pub struct TerminalManager {
    instances: Arc<Mutex<HashMap<String, Arc<Terminal>>>>,
    /// Read while a terminal is ending, so that quitting can wait for it.
    ending: Arc<RwLock<()>>,
}

impl TerminalManager {
    pub fn is_empty(&self) -> bool {
        self.instances.lock().is_ok_and(|t| t.is_empty())
    }

    pub fn spawn(
        &self,
        app: crate::host::Events,
        pty_id: String,
        cwd: String,
        cols: u16,
        rows: u16,
    ) -> Result<(), String> {
        let shell = default_shell();
        let args: Vec<String> = if cfg!(windows) {
            Vec::new()
        } else {
            vec!["-l".to_string()]
        };
        let data = app.clone();
        let id = pty_id.clone();
        self.start(pty_id.clone(), cwd, shell, args, cols, rows,
            move |chunk| {
                let _ = data.emit("pty-data", PtyDataPayload { pty_id: id.clone(), data: chunk });
            },
            move |exit_code| {
                let _ = app.emit("pty-exit", PtyExitPayload { pty_id: pty_id.clone(), exit_code });
            })

    }

    #[allow(clippy::too_many_arguments)]
    fn start(
        &self,
        pty_id: String,
        cwd: String,
        program: String,
        args: Vec<String>,
        cols: u16,
        rows: u16,
        on_data: impl Fn(String) + Send + 'static,
        on_exit: impl FnOnce(Option<u32>) + Send + 'static,
    ) -> Result<(), String> {
        // Kill any existing PTY under this ID
        let _ = self.kill(&pty_id);

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(8),
                cols: cols.max(20),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Failed to open PTY: {}", e))?;
        #[cfg(unix)]
        edit_as_utf8(pair.master.as_ref());

        let mut cmd = CommandBuilder::new(&program);
        for arg in &args {
            cmd.arg(arg);
        }
        if std::path::Path::new(&cwd).exists() {
            cmd.cwd(&cwd);
        }
        for (name, value) in user_env::for_child() {
            cmd.env(name, value);
        }
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");

        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Failed to spawn `{}`: {}", program, e))?;

        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("Failed to clone PTY reader: {}", e))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("Failed to acquire PTY writer: {}", e))?;

        let (running, ended) = mpsc::channel::<()>();
        let terminal = Arc::new(Terminal {
            pid: child.process_id(),
            ended: Mutex::new(Some(ended)),
            pty: Mutex::new(PtyInstance { master: pair.master, writer }),
        });
        // Not kept alive by the thread that waits for it: Windows ends the shell once it is dropped
        let this = Arc::downgrade(&terminal);

        {
            let mut guard = self.instances.lock().map_err(|_| "PTY lock poisoned")?;
            guard.insert(pty_id.clone(), terminal);
        }

        let (reading, read) = mpsc::channel::<()>();
        std::thread::spawn(move || {
            let _reading = reading;
            let mut buf = [0u8; 4096];
            let mut text = Utf8Stream::default();
            let send = |chunk: String| {
                if !chunk.is_empty() {
                    on_data(chunk);
                }
            };
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => send(text.push(&buf[..n])),
                    Err(_) => break,
                }
            }
            send(text.finish());
        });

        let (instances, ending) = (self.instances.clone(), self.ending.clone());
        std::thread::spawn(move || {
            let exit_code = child.wait().ok().map(|status| status.exit_code());
            drop(running);
            let busy = ending.read();
            let done = instances.lock().ok().and_then(|mut guard| {
                let same = guard.get(&pty_id).is_some_and(|t| Arc::as_ptr(t) == this.as_ptr());
                if same { guard.remove(&pty_id) } else { None }
            });
            // It may have left programs behind. Windows also keeps the output open until its
            // terminal is closed.
            end(done.into_iter().collect());
            drop(busy);
            // The last of the output comes first, unless something else holds on to the terminal
            let _ = read.recv_timeout(Duration::from_millis(500));
            on_exit(exit_code);
        });

        Ok(())
    }

    pub fn write(&self, pty_id: &str, data: &str) -> Result<(), String> {
        let inst = {
            let guard = self.instances.lock().map_err(|_| "PTY lock poisoned")?;
            guard
                .get(pty_id)
                .cloned()
                .ok_or_else(|| format!("PTY `{}` not found", pty_id))?
        };
        let mut locked = inst.pty.lock().map_err(|_| "PTY instance lock poisoned")?;
        locked
            .writer
            .write_all(data.as_bytes())
            .map_err(|e| format!("PTY write failed: {}", e))?;
        locked
            .writer
            .flush()
            .map_err(|e| format!("PTY flush failed: {}", e))?;
        Ok(())
    }

    pub fn resize(&self, pty_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let inst = {
            let guard = self.instances.lock().map_err(|_| "PTY lock poisoned")?;
            guard
                .get(pty_id)
                .cloned()
                .ok_or_else(|| format!("PTY `{}` not found", pty_id))?
        };
        let locked = inst.pty.lock().map_err(|_| "PTY instance lock poisoned")?;
        locked
            .master
            .resize(PtySize {
                rows: rows.max(4),
                cols: cols.max(10),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("PTY resize failed: {}", e))?;
        Ok(())
    }

    /// Ends the shell and what runs in it, and waits until they have ended.
    pub fn kill(&self, pty_id: &str) -> Result<(), String> {
        let _busy = self.ending.read();
        let terminal = self.instances.lock().map_err(|_| "PTY lock poisoned")?.remove(pty_id);
        end(terminal.into_iter().collect());
        Ok(())
    }

    /// Ends all terminals, and waits for those that were ending already.
    pub fn kill_all(&self) {
        let terminals = match self.instances.lock() {
            Ok(mut guard) => std::mem::take(&mut *guard),
            Err(_) => return,
        };
        end(terminals.into_values().collect());
        drop(self.ending.write());
    }
}

fn end(terminals: Vec<Arc<Terminal>>) {
    // Before the terminal is closed, which would submit a command that is only half typed
    #[cfg(unix)]
    end_sessions(&terminals.iter().filter_map(|t| Some(t.pid? as libc::pid_t)).collect::<Vec<_>>());
    let shells: Vec<_> =
        terminals.iter().filter_map(|t| Some((t.pid, t.ended.lock().ok()?.take()?))).collect();
    // On Windows this ends everything attached to it
    drop(terminals);
    let left = still_running(shells, Duration::from_secs(if cfg!(windows) { 2 } else { 3 }));
    // Except a terminal that is only starting, which does not hear that it was closed
    #[cfg(windows)]
    if !left.is_empty() {
        crate::end_tree::end_trees(left.iter().filter_map(|(pid, _)| *pid));
        still_running(left, Duration::from_secs(3));
    }
    #[cfg(unix)]
    drop(left);
}

type Shell = (Option<u32>, Receiver<()>);

/// Waits for these shells to end, and returns those that have not.
fn still_running(shells: Vec<Shell>, patience: Duration) -> Vec<Shell> {
    let deadline = Instant::now() + patience;
    shells
        .into_iter()
        .filter(|(_, ended)| {
            let left = deadline.saturating_duration_since(Instant::now());
            matches!(ended.recv_timeout(left), Err(mpsc::RecvTimeoutError::Timeout))
        })
        .collect()
}

/// Ends all programs of these sessions. Jobs of a shell have process groups of their own, so
/// neither its group nor a hangup of the terminal reaches them all.
#[cfg(unix)]
fn end_sessions(leaders: &[libc::pid_t]) {
    // A hangup is how terminals close. What takes it as something else is told again, then stopped
    // for good, twice, as it can start another program in between.
    for (signal, patience) in [
        (libc::SIGHUP, 500),
        (libc::SIGTERM, 1500),
        (libc::SIGKILL, 250),
        (libc::SIGKILL, 250),
    ] {
        for pid in members(leaders) {
            unsafe {
                libc::kill(pid, signal);
                // One that is paused only takes it once it goes on
                libc::kill(pid, libc::SIGCONT);
            }
        }
        let deadline = Instant::now() + Duration::from_millis(patience);
        while !members(leaders).is_empty() {
            if Instant::now() >= deadline {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        if members(leaders).is_empty() {
            return;
        }
    }
}

/// The running programs of these sessions that may be ended.
#[cfg(unix)]
fn members(leaders: &[libc::pid_t]) -> Vec<libc::pid_t> {
    if leaders.is_empty() {
        return Vec::new();
    }
    all_pids()
        .into_iter()
        .filter(|&pid| pid > 1)
        .filter(|&pid| unsafe { leaders.contains(&libc::getsid(pid)) && libc::kill(pid, 0) == 0 })
        .collect()
}

#[cfg(target_os = "macos")]
fn all_pids() -> Vec<libc::pid_t> {
    let count = unsafe { libc::proc_listallpids(std::ptr::null_mut(), 0) };
    // Room for those that start in the meantime
    let mut pids: Vec<libc::pid_t> = vec![0; count.max(0) as usize + 256];
    let size = std::mem::size_of_val(pids.as_slice()) as libc::c_int;
    let count = unsafe { libc::proc_listallpids(pids.as_mut_ptr().cast(), size) };
    pids.truncate(count.max(0) as usize);
    pids
}

#[cfg(all(unix, not(target_os = "macos")))]
fn all_pids() -> Vec<libc::pid_t> {
    std::fs::read_dir("/proc")
        .into_iter()
        .flatten()
        .filter_map(|entry| entry.ok()?.file_name().to_str()?.parse().ok())
        .collect()
}

fn default_shell() -> String {
    #[cfg(windows)]
    {
        if std::env::var("COMSPEC").is_ok() {
            return "powershell.exe".to_string();
        }
        return "cmd.exe".to_string();
    }
    #[cfg(not(windows))]
    {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_manager_errors_cleanly_for_missing_pty() {
        let mgr = TerminalManager::default();
        assert!(mgr.write("missing", "ls\n").is_err());
        assert!(mgr.resize("missing", 80, 24).is_err());
        assert!(mgr.kill("missing").is_ok());
        mgr.kill_all();
    }

    #[test]
    fn keeps_characters_that_arrive_in_pieces() {
        let whole = "a\u{e9}\u{5c71}\u{1f600}z";
        for size in 1..=whole.len() {
            let mut stream = Utf8Stream::default();
            let text: String = whole.as_bytes().chunks(size).map(|c| stream.push(c)).collect();
            assert_eq!(text, whole);
            assert_eq!(stream.finish(), "");
        }

        let mut stream = Utf8Stream::default();
        assert_eq!(stream.push(b"\xf0\x9f"), "");
        assert_eq!(stream.push(b"\x98\x80"), "\u{1f600}");
        assert_eq!(stream.push(b"a\xffb\xc3"), "a\u{fffd}b");
        // Not the rest of it after all
        assert_eq!(stream.push(b"c\xe5\xb1"), "\u{fffd}c");
        assert_eq!(stream.finish(), "\u{fffd}");
    }

    #[cfg(unix)]
    #[test]
    fn a_terminal_edits_whole_characters() {
        let mgr = TerminalManager::default();
        let (output, exit) = start(&mgr, "t", "stty", &["-a"]);
        assert!(exit.recv_timeout(Duration::from_secs(20)).is_ok());
        let output = output.lock().unwrap();
        assert!(output.contains("iutf8") && !output.contains("-iutf8"), "{output}");
    }

    /// Runs a program in a terminal and collects what it prints and how it ends.
    fn start(
        mgr: &TerminalManager,
        id: &str,
        program: &str,
        args: &[&str],
    ) -> (Arc<Mutex<String>>, Receiver<Option<u32>>) {
        let output = Arc::new(Mutex::new(String::new()));
        let (tx, exit) = mpsc::channel();
        let seen = output.clone();
        mgr.start(
            id.into(),
            ".".into(),
            program.into(),
            args.iter().map(|a| a.to_string()).collect(),
            80,
            24,
            move |data| seen.lock().unwrap().push_str(&data),
            move |code| tx.send(code).unwrap(),
        )
        .unwrap();
        // Windows first asks the terminal where the cursor is, and waits for the answer
        #[cfg(windows)]
        mgr.write(id, "\x1b[1;1R").unwrap();
        (output, exit)
    }

    fn within(seconds: u64, done: impl Fn() -> bool) -> bool {
        let deadline = Instant::now() + Duration::from_secs(seconds);
        while !done() {
            if Instant::now() > deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        true
    }

    /// The number printed as `<name>=123;`.
    fn printed(output: &Mutex<String>, name: &str) -> Option<u32> {
        let output = output.lock().unwrap();
        let (_, rest) = output.split_once(&format!("{name}="))?;
        rest.split_once(';')?.0.parse().ok()
    }

    #[cfg(unix)]
    fn runs(pid: u32) -> bool {
        unsafe { libc::kill(pid as libc::pid_t, 0) == 0 }
    }

    #[cfg(windows)]
    fn runs(pid: u32) -> bool {
        let list = std::process::Command::new("tasklist")
            .args(["/nh", "/fo", "csv", "/fi", &format!("PID eq {pid}")])
            .output()
            .unwrap();
        String::from_utf8_lossy(&list.stdout).contains(&format!("\"{pid}\""))
    }

    /// A shell with programs in process groups of their own, in front and behind. On macOS and
    /// Linux one ignores the hangup, and one everything that can be ignored.
    #[cfg(unix)]
    fn busy_shell(mgr: &TerminalManager, id: &str) -> Vec<u32> {
        let script = "set -m
            sh -c 'trap \"\" HUP; echo \"quiet=$$;\"; exec sleep 300' &
            sh -c 'trap \"\" HUP TERM INT; echo \"stubborn=$$;\"; exec sleep 300' &
            sh -c 'echo \"front=$$;\"; exec sleep 300'";
        let (output, _) = start(mgr, id, "sh", &["-c", script]);
        pids(&output, &["quiet", "stubborn", "front"])
    }

    #[cfg(windows)]
    fn busy_shell(mgr: &TerminalManager, id: &str) -> Vec<u32> {
        let script = "$p = Start-Process ping -ArgumentList '-n 300 127.0.0.1' -NoNewWindow -PassThru -RedirectStandardOutput NUL; \"shell=$PID;\"; \"behind=$($p.Id);\"; ping -n 300 127.0.0.1 > $null";
        let (output, _) = start(mgr, id, "powershell.exe", &["-NoProfile", "-Command", script]);
        pids(&output, &["shell", "behind"])
    }

    fn pids(output: &Mutex<String>, names: &[&str]) -> Vec<u32> {
        let all = || names.iter().map(|n| printed(output, n)).collect::<Option<Vec<_>>>();
        assert!(within(30, || all().is_some()), "{:?}", output.lock().unwrap());
        all().unwrap()
    }

    #[test]
    fn ends_the_shell_and_everything_that_runs_in_it() {
        let mgr = TerminalManager::default();
        let first = busy_shell(&mgr, "first");
        let others = [busy_shell(&mgr, "second"), busy_shell(&mgr, "third")].concat();
        assert!(first.iter().chain(&others).all(|&pid| runs(pid)));

        mgr.kill("first").unwrap();
        assert!(within(5, || !first.iter().any(|&pid| runs(pid))), "still running: {first:?}");
        assert!(mgr.write("first", "x").is_err());
        assert!(others.iter().all(|&pid| runs(pid)), "ended another terminal: {others:?}");

        mgr.kill_all();
        assert!(within(5, || !others.iter().any(|&pid| runs(pid))), "still running: {others:?}");
    }

    #[test]
    fn ends_a_shell_that_is_only_starting() {
        let mgr = TerminalManager::default();
        let program = if cfg!(windows) { "powershell.exe" } else { "sh" };
        for wait in [0, 100, 400] {
            start(&mgr, "t", program, &[]);
            let pid = mgr.instances.lock().unwrap()["t"].pid.unwrap();
            std::thread::sleep(Duration::from_millis(wait));
            mgr.kill("t").unwrap();
            assert!(within(3, || !runs(pid)), "still running after {wait} ms: {pid}");
        }
    }

    #[test]
    fn a_shell_that_ends_by_itself_leaves_nothing_behind() {
        let mgr = TerminalManager::default();
        #[cfg(unix)]
        let (output, exit) = start(
            &mgr,
            "t",
            "sh",
            &["-c", "set -m; sh -c 'trap \"\" HUP; echo \"left=$$;\"; exec sleep 300' & sleep 1; exit 0"],
        );
        #[cfg(windows)]
        let (output, exit) = start(&mgr, "t", "powershell.exe", &["-NoProfile", "-Command", "$p = Start-Process ping -ArgumentList '-n 300 127.0.0.1' -NoNewWindow -PassThru -RedirectStandardOutput NUL; \"left=$($p.Id);\"; Start-Sleep 1"]);
        let left = pids(&output, &["left"]);
        assert!(exit.recv_timeout(Duration::from_secs(20)).is_ok());
        assert!(within(5, || !runs(left[0])), "still running: {left:?}");
    }

    #[test]
    fn quitting_waits_for_a_terminal_that_is_ending() {
        let mgr = Arc::new(TerminalManager::default());
        let programs = busy_shell(&mgr, "t");
        let closing = mgr.clone();
        let tab = std::thread::spawn(move || closing.kill("t"));
        assert!(within(5, || !mgr.instances.lock().unwrap().contains_key("t")));
        mgr.kill_all();
        #[cfg(unix)]
        assert!(!programs.iter().any(|&pid| runs(pid)), "still running: {programs:?}");
        // Windows ends the rest without Sangi
        #[cfg(windows)]
        assert!(within(5, || !programs.iter().any(|&pid| runs(pid))), "still running: {programs:?}");
        tab.join().unwrap().unwrap();
    }

    #[test]
    fn notices_a_shell_that_ends_by_itself() {
        let mgr = TerminalManager::default();
        #[cfg(unix)]
        let (output, exit) = start(&mgr, "t", "sh", &["-c", "echo bye; exit 3"]);
        #[cfg(windows)]
        let (output, exit) = start(&mgr, "t", "cmd.exe", &["/c", "echo bye& exit 3"]);
        assert_eq!(exit.recv_timeout(Duration::from_secs(20)), Ok(Some(3)));
        assert!(output.lock().unwrap().contains("bye"));
        assert!(mgr.write("t", "x").is_err());
    }

    #[test]
    fn default_shell_returns_non_empty_executable() {
        assert!(!default_shell().trim().is_empty());
    }
}
