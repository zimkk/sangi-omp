//! Update checks and installs for the engine (the omp CLI) and for Sangi itself.

use crate::omp::{
    detect_omp, emit_install_log, resolve_omp_binary, run_logged, OmpDetectResult,
};
use serde::Serialize;
use std::process::Stdio;
use std::time::Duration;
use tauri::AppHandle;
use tokio::process::Command;

#[cfg(windows)]
const INSTALL_SCRIPT: &str = include_str!("../../scripts/install.ps1");
#[cfg(not(windows))]
const INSTALL_SCRIPT: &str = include_str!("../../scripts/install.sh");

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OmpUpdateCheck {
    /// The newer version omp offers on its update channel, or none when it is up to date.
    pub available: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateResult {
    /// The installer was started and needs the app closed to finish.
    pub must_quit: bool,
}

/// Reads the output of `omp update --check`. None when it holds no verdict.
pub fn parse_omp_update_check(output: &str) -> Option<OmpUpdateCheck> {
    const AVAILABLE: &str = "New version available:";
    if let Some(at) = output.find(AVAILABLE) {
        let version: String = output[at + AVAILABLE.len()..]
            .trim_start()
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+'))
            .collect();
        return (!version.is_empty()).then_some(OmpUpdateCheck {
            available: Some(version),
        });
    }
    output
        .contains("Already up to date")
        .then_some(OmpUpdateCheck { available: None })
}

fn hide_console(cmd: &mut Command) {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

pub async fn check_omp_update(custom_path: Option<String>) -> Result<OmpUpdateCheck, String> {
    crate::user_env::ready().await;
    let binary =
        resolve_omp_binary(custom_path.as_deref()).ok_or_else(|| "Sangi's engine is not installed".to_string())?;
    let mut cmd = Command::new(&binary);
    crate::user_env::apply(&mut cmd);
    cmd.args(["update", "--check"])
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    hide_console(&mut cmd);
    let output = tokio::time::timeout(Duration::from_secs(45), cmd.output())
        .await
        .map_err(|_| "Sangi did not finish checking for updates in time".to_string())?
        .map_err(|e| format!("Failed to run Sangi's engine: {}", e))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_omp_update_check(&stdout).ok_or_else(|| {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.lines().chain(stdout.lines()).find(|l| !l.trim().is_empty());
        detail
            .map(|l| l.trim().to_string())
            .unwrap_or_else(|| "Sangi could not check for updates".to_string())
    })
}

/// Updates omp with its own updater, which knows how this copy was installed.
pub async fn update_omp(
    app: AppHandle,
    custom_path: Option<String>,
) -> Result<OmpDetectResult, String> {
    crate::user_env::ready().await;
    let binary =
        resolve_omp_binary(custom_path.as_deref()).ok_or_else(|| "Sangi's engine is not installed".to_string())?;
    let mut cmd = Command::new(&binary);
    cmd.arg("update").env("NO_COLOR", "1");
    let last_line = run_logged(&app, cmd)
        .await
        .map_err(|e| format!("The update failed: {}", e))?;
    emit_install_log(&app, "info", last_line);
    Ok(detect_omp(custom_path).await)
}

/// The Windows installer type this copy came from. Running the other type would install a
/// second copy next to it.
#[cfg(any(windows, test))]
fn windows_installer_kind(
    exe: &std::path::Path,
    local_app_data: Option<&std::path::Path>,
) -> &'static str {
    match local_app_data {
        Some(dir) if exe.starts_with(dir) => "nsis",
        _ => "msi",
    }
}

/// The .app folder a macOS executable is in.
#[cfg(any(target_os = "macos", test))]
fn mac_bundle(exe: &std::path::Path) -> Option<&std::path::Path> {
    exe.ancestors().find(|dir| dir.extension().is_some_and(|ext| ext == "app"))
}

/// macOS runs an app opened straight from a download from a copy of its own, made for that once.
#[cfg(any(target_os = "macos", test))]
fn is_translocated(exe: &std::path::Path) -> bool {
    exe.components().any(|part| part.as_os_str() == "AppTranslocation")
}

/// Whether this copy of Sangi is one whose path is gone later: such a copy, or the one on the
/// disk image. An app on an external drive stays, so /Volumes alone says nothing.
#[cfg(target_os = "macos")]
pub fn is_passing_copy(exe: &std::path::Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let read_only = std::ffi::CString::new(exe.as_os_str().as_bytes()).is_ok_and(|path| {
        // SAFETY: the path ends with a zero, and the struct is only read when it was filled in.
        unsafe {
            let mut info: libc::statfs = std::mem::zeroed();
            libc::statfs(path.as_ptr(), &mut info) == 0
                && info.f_flags & libc::MNT_RDONLY as u32 != 0
        }
    });
    read_only || is_translocated(exe)
}

/// Downloads the latest Sangi release and installs it with the install script that
/// ships in this repository.
pub async fn update_app(app: AppHandle) -> Result<AppUpdateResult, String> {
    #[cfg(any(windows, target_os = "macos"))]
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    if is_passing_copy(&exe) {
        return Err("Move Sangi to your Applications folder, open it from there, then update.".to_string());
    }
    let dir = std::env::temp_dir().join(format!("sangi-omp-update-{}", std::process::id()));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    #[cfg(windows)]
    let cmd = {
        let script = dir.join("install.ps1");
        std::fs::write(&script, INSTALL_SCRIPT).map_err(|e| e.to_string())?;
        let local = std::env::var_os("LOCALAPPDATA").map(std::path::PathBuf::from);
        let mut cmd = Command::new("powershell");
        cmd.args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"])
            .arg(&script)
            .env("SANGI_OMP_UPDATE", windows_installer_kind(&exe, local.as_deref()));
        cmd
    };

    #[cfg(not(windows))]
    let cmd = {
        let script = dir.join("install.sh");
        std::fs::write(&script, INSTALL_SCRIPT).map_err(|e| e.to_string())?;
        let mut cmd = Command::new("sh");
        #[cfg(target_os = "macos")]
        let installed = mac_bundle(&exe).ok_or_else(|| {
            "Sangi is not running as an app. Download the new version from the release page."
                .to_string()
        })?;
        // Only an AppImage can replace itself; a .deb belongs to the package manager
        #[cfg(not(target_os = "macos"))]
        let installed = std::env::var_os("APPIMAGE").ok_or_else(|| {
            "This copy was installed as a package. Download the new .deb or .rpm from the release page."
                .to_string()
        })?;
        cmd.arg(&script).env("SANGI_OMP_UPDATE", "1").env("SANGI_OMP_DEST", installed);
        cmd
    };

    let result = run_logged(&app, cmd).await;
    let _ = std::fs::remove_dir_all(&dir);
    result.map_err(|e| format!("The update failed: {}", e))?;
    Ok(AppUpdateResult {
        must_quit: cfg!(windows),
    })
}

pub fn is_web_link(url: &str) -> bool {
    (url.starts_with("https://") || url.starts_with("http://"))
        && !url.chars().any(|c| c.is_whitespace() || c.is_control())
}

/// Opens a web page in the user's browser.
pub fn open_external(url: &str) -> Result<(), String> {
    if !is_web_link(url) {
        return Err("Only web links can be opened".to_string());
    }
    let mut cmd = if cfg!(windows) {
        let mut c = std::process::Command::new("rundll32");
        c.arg("url.dll,FileProtocolHandler");
        c
    } else if cfg!(target_os = "macos") {
        std::process::Command::new("open")
    } else {
        std::process::Command::new("xdg-open")
    };
    crate::browsers::outside(&mut cmd);
    cmd.arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open the browser: {}", e))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn the_windows_install_script_is_plain_text() {
        // Windows PowerShell trips over a byte order mark from the web, and misreads
        // other characters in a file without one
        assert!(include_str!("../../scripts/install.ps1").is_ascii());
    }

    #[test]
    fn parse_omp_update_check_reads_both_verdicts() {
        let available = |s: &str| parse_omp_update_check(s).map(|c| c.available);
        assert_eq!(
            available("Current version: 19.8.10\n✓ Already up to date\n"),
            Some(None)
        );
        assert_eq!(
            available("Current version: 19.8.10\nNew version available: 19.9.0-canary.1\n"),
            Some(Some("19.9.0-canary.1".to_string()))
        );
        assert_eq!(
            available("New version available: 19.9.0\u{1b}[39m\n"),
            Some(Some("19.9.0".to_string()))
        );
        assert_eq!(available("Failed to check for updates"), None);
        assert_eq!(available("New version available: "), None);
    }

    #[test]
    fn windows_installer_kind_follows_the_install_location() {
        let local = Path::new("/users/me/local");
        assert_eq!(
            windows_installer_kind(Path::new("/users/me/local/Sangi/a.exe"), Some(local)),
            "nsis"
        );
        assert_eq!(
            windows_installer_kind(Path::new("/program files/Sangi/a.exe"), Some(local)),
            "msi"
        );
        assert_eq!(windows_installer_kind(Path::new("/x/a.exe"), None), "msi");
    }

    #[test]
    fn a_mac_app_is_updated_where_it_is() {
        let bundle = |exe: &'static str| mac_bundle(Path::new(exe));
        assert_eq!(
            bundle("/Users/me/Applications/Sangi-omp.app/Contents/MacOS/sangi-omp"),
            Some(Path::new("/Users/me/Applications/Sangi-omp.app"))
        );
        assert_eq!(bundle("/Users/me/sangi-omp/target/debug/sangi-omp"), None);
        assert!(is_translocated(Path::new(
            "/private/var/folders/x/T/AppTranslocation/1-2/d/Sangi-omp.app/Contents/MacOS/sangi-omp"
        )));
        assert!(!is_translocated(Path::new(
            "/Volumes/Work/Sangi-omp.app/Contents/MacOS/sangi-omp"
        )));
    }

    #[test]
    fn open_external_accepts_web_links_only() {
        assert!(open_external("file:///etc/passwd").is_err());
        assert!(open_external("javascript:alert(1)").is_err());
        assert!(open_external("https://a.example/ --flag").is_err());
    }
}
