//! The web browsers of this computer, so that people choose where a page opens.

use crate::updates::is_web_link;
use serde::Serialize;
use std::process::Command;

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Browser {
    pub id: String,
    pub name: String,
    /// The one that links open in.
    pub default: bool,
}

/// Stands for the one that links open in, when the system does not say which that is.
const ANY: &str = "default";

/// All browsers, the default one first.
pub fn list() -> Vec<Browser> {
    let default = system::default();
    let mut found: Vec<Browser> = Vec::new();
    for (id, name) in system::installed() {
        let is_default = default.as_ref().is_some_and(|d| d.eq_ignore_ascii_case(&id));
        match found.iter_mut().find(|b| b.name == name) {
            // Two copies of one program look the same to people
            Some(known) if is_default => *known = Browser { id, name, default: true },
            Some(_) => {}
            None => found.push(Browser { id, name, default: is_default }),
        }
    }
    if !found.iter().any(|b| b.default) {
        let name = "Your default browser".to_string();
        found.push(Browser { id: ANY.to_string(), name, default: true });
    }
    found.sort_by_key(|b| (!b.default, b.name.to_lowercase()));
    found
}

/// Opens a page in one of the browsers of the list, and in no other program.
pub fn open(id: &str, url: &str) -> Result<(), String> {
    if !is_web_link(url) {
        return Err("Only web links can be opened".to_string());
    }
    if id == ANY {
        return crate::updates::open_external(url);
    }
    let known = system::installed().into_iter().find(|(found, _)| found == id);
    let (id, name) = known.ok_or("This browser is no longer installed. Choose another one.")?;
    let mut command = system::command(&id, url).ok_or(format!("{name} could not be opened."))?;
    outside(&mut command);
    let mut child = command.spawn().map_err(|e| format!("{name} could not be opened: {e}"))?;
    std::thread::spawn(move || child.wait());
    Ok(())
}

/// An AppImage sets where to find what is packed in it. Other programs must not look there.
pub fn outside(command: &mut Command) {
    let Some(inside) = std::env::var_os("APPDIR").filter(|_| cfg!(target_os = "linux")) else { return };
    let vars = std::env::vars_os().filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)));
    for (name, value) in without(vars, &inside.to_string_lossy()) {
        match value {
            Some(value) => command.env(name, value),
            None => command.env_remove(name),
        };
    }
}

/// The variables that have to change so that nothing leads into this folder. None is to be unset.
fn without(vars: impl Iterator<Item = (String, String)>, inside: &str) -> Vec<(String, Option<String>)> {
    // Set by the start script of an AppImage, whatever the user has
    let ours = ["APPDIR", "APPIMAGE", "ARGV0", "GDK_BACKEND", "GTK_THEME"];
    vars.filter_map(|(name, value)| {
        if ours.contains(&name.as_str()) {
            return Some((name, None));
        }
        if !value.split(':').any(|part| part.starts_with(inside)) {
            return None;
        }
        let mut left: Vec<&str> = value.split(':').filter(|p| !p.is_empty() && !p.starts_with(inside)).collect();
        if name == "XDG_DATA_DIRS" {
            for usual in ["/usr/local/share", "/usr/share"] {
                if !left.iter().any(|p| p.trim_end_matches('/') == usual) {
                    left.push(usual);
                }
            }
        }
        let left = left.join(":");
        Some((name, Some(left).filter(|v| !v.is_empty())))
    })
    .collect()
}

#[cfg(windows)]
mod system {
    use super::Command;
    use std::path::{Path, PathBuf};
    use windows::core::{HSTRING, PWSTR};
    use windows::Win32::UI::Shell::{AssocQueryStringW, ASSOCF_NONE, ASSOCSTR_EXECUTABLE};
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;

    const LIST: &str = r"SOFTWARE\Clients\StartMenuInternet";

    /// The program in a command line, which has quotes when there are spaces in it.
    pub(super) fn program_of(command: &str) -> PathBuf {
        let command = command.trim();
        match command.strip_prefix('"') {
            Some(rest) => rest.split('"').next().unwrap_or_default().into(),
            None => match command.to_ascii_lowercase().find(".exe") {
                Some(at) => command[..at + 4].into(),
                None => command.into(),
            },
        }
    }

    pub fn installed() -> Vec<(String, String)> {
        let mut found = Vec::new();
        for root in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
            let Ok(all) = RegKey::predef(root).open_subkey(LIST) else { continue };
            for key in all.enum_keys().flatten() {
                // Internet Explorer is still listed, and opens Edge
                if key.eq_ignore_ascii_case("IEXPLORE.EXE") {
                    continue;
                }
                let Ok(entry) = all.open_subkey(&key) else { continue };
                let command: String = entry
                    .open_subkey(r"shell\open\command")
                    .and_then(|c| c.get_value(""))
                    .unwrap_or_default();
                let program = program_of(&command);
                if !program.is_file() {
                    continue;
                }
                let name: String = entry.get_value("").unwrap_or_default();
                let stem = || program.file_stem().unwrap_or_default().to_string_lossy().to_string();
                // Some name a place in a file where the name is
                let named = !name.trim().is_empty() && !name.starts_with('@');
                let name = if named { name.trim().to_string() } else { stem() };
                found.push((program.to_string_lossy().to_string(), name));
            }
        }
        found
    }

    pub fn default() -> Option<String> {
        let mut text = [0u16; 1024];
        let mut length = text.len() as u32;
        unsafe {
            AssocQueryStringW(
                ASSOCF_NONE,
                ASSOCSTR_EXECUTABLE,
                &HSTRING::from("https"),
                &HSTRING::from("open"),
                Some(PWSTR(text.as_mut_ptr())),
                &mut length,
            )
        }
        .ok()
        .ok()?;
        let end = text.iter().position(|c| *c == 0)?;
        Some(String::from_utf16_lossy(&text[..end])).filter(|path| Path::new(path).is_file())
    }

    pub fn command(id: &str, url: &str) -> Option<Command> {
        let mut command = Command::new(id);
        command.arg(url);
        Some(command)
    }
}

#[cfg(target_os = "macos")]
mod system {
    use super::Command;
    use objc2::rc::Retained;
    use objc2::{msg_send, runtime::AnyObject};
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{ns_string, NSBundle, NSFileManager, NSString, NSURL};

    fn a_page() -> Option<Retained<NSURL>> {
        NSURL::URLWithString(ns_string!("https://example.com"))
    }

    fn path_of(app: &NSURL) -> Option<String> {
        Some(app.path()?.to_string())
    }

    /// Terminals and mail programs open web links too. Browsers say that they go on with a page
    /// from another device, or show the files that pages are made of.
    fn is_browser(app: &NSURL) -> bool {
        let Some(info) = NSBundle::bundleWithURL(app).and_then(|b| b.infoDictionary()) else {
            return false;
        };
        let says = |key: &NSString, what: &str| {
            info.objectForKey(key).is_some_and(|value: Retained<AnyObject>| {
                let text: Retained<NSString> = unsafe { msg_send![&*value, description] };
                text.to_string().contains(what)
            })
        };
        says(ns_string!("NSUserActivityTypes"), "NSUserActivityTypeBrowsingWeb")
            || says(ns_string!("CFBundleDocumentTypes"), "html")
    }

    pub fn installed() -> Vec<(String, String)> {
        let Some(page) = a_page() else { return Vec::new() };
        let files = NSFileManager::defaultManager();
        NSWorkspace::sharedWorkspace()
            .URLsForApplicationsToOpenURL(&page)
            .iter()
            .filter(|app| is_browser(app))
            .filter_map(|app| {
                let path = path_of(&app)?;
                let name = files.displayNameAtPath(&NSString::from_str(&path)).to_string();
                Some((path, name.trim_end_matches(".app").to_string()))
            })
            .collect()
    }

    pub fn default() -> Option<String> {
        path_of(&*NSWorkspace::sharedWorkspace().URLForApplicationToOpenURL(&*a_page()?)?)
    }

    pub fn command(id: &str, url: &str) -> Option<Command> {
        let mut command = Command::new("/usr/bin/open");
        command.args(["-a", id, url]);
        Some(command)
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod system {
    use super::{desktop_entry, words_of, Command};
    use std::collections::HashSet;
    use std::path::PathBuf;

    fn folders() -> Vec<PathBuf> {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
        let own = var("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| Some(dirs::home_dir()?.join(".local/share")));
        let shared = var("XDG_DATA_DIRS").unwrap_or("/usr/local/share:/usr/share".into());
        let usual = ["/var/lib/flatpak/exports/share", "/var/lib/snapd/desktop"];
        own.into_iter()
            .chain(shared.split(':').map(PathBuf::from))
            .chain(usual.map(PathBuf::from))
            .map(|folder| folder.join("applications"))
            .collect()
    }

    fn entry(id: &str) -> Option<(String, String)> {
        folders()
            .iter()
            .find_map(|folder| std::fs::read_to_string(folder.join(id)).ok())
            .and_then(|text| desktop_entry(&text))
    }

    pub fn installed() -> Vec<(String, String)> {
        let mut seen = HashSet::new();
        let mut found = Vec::new();
        for file in folders().iter().flat_map(std::fs::read_dir).flatten().flatten() {
            let id = file.file_name().to_string_lossy().to_string();
            // The first folder with a file of this name is the one that counts
            if id.ends_with(".desktop") && seen.insert(id.clone()) {
                if let Some((name, _)) = entry(&id) {
                    found.push((id, name));
                }
            }
        }
        found
    }

    pub fn default() -> Option<String> {
        // It asks the desktop, which may never answer
        let mut asking = Command::new("timeout");
        asking.args(["2", "xdg-settings", "get", "default-web-browser"]);
        super::outside(&mut asking);
        let id = String::from_utf8(asking.output().ok()?.stdout).ok()?.trim().to_string();
        Some(id).filter(|id| !id.is_empty())
    }

    pub fn command(id: &str, url: &str) -> Option<Command> {
        let words = words_of(&entry(id)?.1, url);
        let (program, args) = words.split_first()?;
        let mut command = Command::new(program);
        command.args(args);
        Some(command)
    }
}

/// Name and command of a Linux desktop file, when it is that of a browser.
#[cfg_attr(any(windows, target_os = "macos"), allow(dead_code))]
fn desktop_entry(text: &str) -> Option<(String, String)> {
    let mut lines = text.lines().map(str::trim).skip_while(|l| *l != "[Desktop Entry]").skip(1);
    let own: Vec<&str> = lines.by_ref().take_while(|l| !l.starts_with('[')).collect();
    let pairs: Vec<(&str, &str)> = own.iter().filter_map(|line| line.split_once('=')).collect();
    let value = |key: &str| pairs.iter().find(|(k, _)| k.trim() == key).map(|(_, v)| v.trim());
    let hidden = ["Hidden", "NoDisplay", "Terminal"].iter().any(|k| value(k) == Some("true"));
    let browser = value("Categories")?.split(';').any(|c| c == "WebBrowser")
        && value("MimeType")?.split(';').any(|m| m == "x-scheme-handler/https");
    let entry = (value("Name")?.to_string(), value("Exec")?.to_string());
    (browser && !hidden).then_some(entry)
}

/// The words of such a command, with the page where it wants one.
#[cfg_attr(any(windows, target_os = "macos"), allow(dead_code))]
fn words_of(command: &str, url: &str) -> Vec<String> {
    let (mut words, mut word, mut quoted, mut any) = (Vec::new(), String::new(), false, false);
    let mut letters = command.chars();
    while let Some(c) = letters.next() {
        match c {
            '"' => (quoted, any) = (!quoted, true),
            '\\' if quoted => word.extend(letters.next()),
            c if c.is_whitespace() && !quoted => {
                if any || !word.is_empty() {
                    words.push(std::mem::take(&mut word));
                }
                any = false;
            }
            c => word.push(c),
        }
    }
    if any || !word.is_empty() {
        words.push(word);
    }
    let mut placed = false;
    let mut words: Vec<String> = words
        .into_iter()
        .filter_map(|word| match word.as_str() {
            "%u" | "%U" | "%f" | "%F" => {
                let first = !std::mem::replace(&mut placed, true);
                first.then(|| url.to_string())
            }
            "%i" | "%c" | "%k" => None,
            // Marks around the address, which flatpak wants with a file only
            "@@" | "@@u" => None,
            _ => Some(word.replace("%%", "%")),
        })
        .collect();
    if !placed {
        words.push(url.to_string());
    }
    words
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exactly_one_browser_is_the_default_and_comes_first() {
        let all = list();
        assert!(all[0].default && !all[0].name.is_empty());
        assert_eq!(all.iter().filter(|b| b.default).count(), 1);
    }

    #[test]
    fn opens_web_pages_in_known_browsers_only() {
        for url in ["file:///C:/x", "--new-window", "https://a b", "javascript:1"] {
            assert!(open(ANY, url).is_err(), "{url}");
        }
        assert!(open("C:/Windows/System32/calc.exe", "https://example.com").is_err());
    }

    #[cfg(windows)]
    #[test]
    fn finds_the_program_in_a_command() {
        let of = |c: &str| system::program_of(c).to_string_lossy().to_string();
        assert_eq!(of(r#""C:\A b\chrome.exe" --x "%1""#), r"C:\A b\chrome.exe");
        assert_eq!(of(r"C:\A b\firefox.exe -url"), r"C:\A b\firefox.exe");
        assert_eq!(of(""), "");
    }

    #[test]
    fn other_programs_do_not_look_into_the_app_image() {
        let vars = [
            ("APPDIR", "/tmp/.mount_x"),
            ("HOME", "/home/a"),
            ("GTK_PATH", "/tmp/.mount_x/usr/lib/gtk-3.0"),
            ("PATH", "/tmp/.mount_x/usr/bin:/usr/bin:/bin"),
            ("XDG_DATA_DIRS", "/tmp/.mount_x/usr/share:/usr/share/"),
        ];
        let set = |name: &str, value: &str| (name.to_string(), Some(value.to_string()));
        let unset = |name: &str| (name.to_string(), None);
        assert_eq!(
            without(vars.iter().map(|(k, v)| (k.to_string(), v.to_string())), "/tmp/.mount_x"),
            [unset("APPDIR"), unset("GTK_PATH"), set("PATH", "/usr/bin:/bin"), set("XDG_DATA_DIRS", "/usr/share/:/usr/local/share")]
        );
    }

    #[test]
    fn reads_linux_desktop_files() {
        let file = |more: &str| {
            format!(
                "[Desktop Entry]\nName=Firefox\nName[de]=Feuerfuchs\nExec=firefox %u\nCategories=Network;WebBrowser;\n\
                 MimeType=text/html;x-scheme-handler/https;\n{more}\n[Desktop Action new]\nName=New window\nExec=x\n"
            )
        };
        let found = Some(("Firefox".to_string(), "firefox %u".to_string()));
        assert_eq!(desktop_entry(&file("")), found);
        assert_eq!(desktop_entry(&file("NoDisplay=true")), None);
        assert_eq!(desktop_entry(&file("").replace("WebBrowser", "Email")), None);

        assert_eq!(words_of("firefox %u", "https://x"), ["firefox", "https://x"]);
        assert_eq!(words_of("\"/opt/A b/x\" --y %U", "https://x"), ["/opt/A b/x", "--y", "https://x"]);
        assert_eq!(
            words_of("flatpak run --file-forwarding org.x @@u %u @@", "https://x"),
            ["flatpak", "run", "--file-forwarding", "org.x", "https://x"]
        );
        assert_eq!(words_of("x", "https://x"), ["x", "https://x"]);
    }
}
