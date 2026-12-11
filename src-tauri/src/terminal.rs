use crate::omp::augmented_path;
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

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

#[derive(Default)]
pub struct TerminalManager {
    instances: Mutex<HashMap<String, Arc<Mutex<PtyInstance>>>>,
}

impl TerminalManager {
    pub fn spawn(
        &self,
        app: AppHandle,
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
        self.spawn_command(app, pty_id, cwd, shell, args, cols, rows)
    }

    pub fn spawn_command(
        &self,
        app: AppHandle,
        pty_id: String,
        cwd: String,
        program: String,
        args: Vec<String>,
        cols: u16,
        rows: u16,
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

        let mut cmd = CommandBuilder::new(&program);
        for arg in &args {
            cmd.arg(arg);
        }
        if std::path::Path::new(&cwd).exists() {
            cmd.cwd(&cwd);
        }
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("PATH", augmented_path());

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

        let inst = Arc::new(Mutex::new(PtyInstance {
            master: pair.master,
            writer,
        }));

        {
            let mut guard = self.instances.lock().map_err(|_| "PTY lock poisoned")?;
            guard.insert(pty_id.clone(), inst);
        }

        let app_clone = app.clone();
        let id_clone = pty_id.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let text = String::from_utf8_lossy(&buf[..n]).to_string();
                        let _ = app_clone.emit(
                            "pty-data",
                            PtyDataPayload {
                                pty_id: id_clone.clone(),
                                data: text,
                            },
                        );
                    }
                    Err(_) => break,
                }
            }
            let exit_code = child.wait().ok().map(|status| status.exit_code());
            let _ = app_clone.emit(
                "pty-exit",
                PtyExitPayload {
                    pty_id: id_clone,
                    exit_code,
                },
            );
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
        let mut locked = inst.lock().map_err(|_| "PTY instance lock poisoned")?;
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
        let locked = inst.lock().map_err(|_| "PTY instance lock poisoned")?;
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

    pub fn kill(&self, pty_id: &str) -> Result<(), String> {
        let mut guard = self.instances.lock().map_err(|_| "PTY lock poisoned")?;
        guard.remove(pty_id);
        Ok(())
    }

    pub fn kill_all(&self) {
        if let Ok(mut guard) = self.instances.lock() {
            guard.clear();
        }
    }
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
    fn default_shell_returns_non_empty_executable() {
        assert!(!default_shell().trim().is_empty());
    }
}
