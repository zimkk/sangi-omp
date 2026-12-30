//! What macOS expects of an app and Tauri leaves to it: the menu bar, text input that types what
//! was typed, and work that goes on while the window is out of sight.

use objc2::rc::Retained;
use objc2::runtime::{AnyObject, ProtocolObject};
use objc2::{msg_send, sel};
use objc2_foundation::{
    ns_string, NSActivityOptions, NSDictionary, NSNumber, NSObjectProtocol, NSProcessInfo,
    NSUserDefaults,
};
use objc2_web_kit::WKWebView;
use std::path::Path;
use std::process::Command;
use std::sync::Mutex;
use tauri::menu::{
    AboutMetadata, Menu, MenuEvent, MenuItem, PredefinedMenuItem as Standard, Submenu,
    HELP_SUBMENU_ID, WINDOW_SUBMENU_ID,
};
use tauri::{AppHandle, Emitter, Manager, Wry};

const GUIDE: &str = "https://github.com/zimkk/sangi-omp/blob/main/docs/guide.md";
/// What the page does itself. The name is also what it is told.
const FOR_PAGE: [&str; 6] =
    ["settings", "new-session", "open-project", "close-tab", "palette", "toggle-sidebar"];

/// WebKit reads these once, so they are set before there is a window. What the user has set for
/// Sangi with `defaults write` still counts.
pub fn set_defaults() {
    let off = NSNumber::new_bool(false);
    let off: &AnyObject = &off;
    let names = [
        // Quotes and dashes in a command or a config file have to stay as they were typed
        ns_string!("WebAutomaticQuoteSubstitutionEnabled"),
        ns_string!("WebAutomaticDashSubstitutionEnabled"),
        ns_string!("WebAutomaticTextReplacementEnabled"),
        ns_string!("WebAutomaticSpellingCorrectionEnabled"),
        // A key that is held repeats, as it does in other terminals, instead of offering accents
        ns_string!("ApplePressAndHoldEnabled"),
    ];
    let defaults = NSDictionary::from_slices(&names, &[off; 5]);
    unsafe { NSUserDefaults::standardUserDefaults().registerDefaults(&defaults) };
}

/// Quit and Close Window are items of our own: the standard ones end the app without the window
/// having saved anything. A key reaches the page first, and the menu only when the page left it.
pub fn menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let item = |id: &str, text: &str, key: Option<&str>| MenuItem::with_id(app, id, text, true, key);
    let line = || Standard::separator(app);
    let about = AboutMetadata {
        name: Some("Sangi".into()),
        version: Some(app.package_info().version.to_string()),
        ..Default::default()
    };
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                "Sangi",
                true,
                &[
                    &Standard::about(app, Some("About Sangi"), Some(about))?,
                    &line()?,
                    &item("settings", "Settings…", Some("Cmd+Comma"))?,
                    &line()?,
                    &Standard::services(app, None)?,
                    &line()?,
                    &Standard::hide(app, Some("Hide Sangi"))?,
                    &Standard::hide_others(app, None)?,
                    &Standard::show_all(app, None)?,
                    &line()?,
                    &item("quit", "Quit Sangi", Some("Cmd+Q"))?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "File",
                true,
                &[
                    &item("new-session", "New Session", Some("Cmd+N"))?,
                    &item("open-project", "Open Project…", None)?,
                    &line()?,
                    &item("close-tab", "Close Tab", Some("Cmd+W"))?,
                ],
            )?,
            // Without these the clipboard keys do nothing in a web view
            &Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &Standard::undo(app, None)?,
                    &Standard::redo(app, None)?,
                    &line()?,
                    &Standard::cut(app, None)?,
                    &Standard::copy(app, None)?,
                    &Standard::paste(app, None)?,
                    &Standard::select_all(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "View",
                true,
                &[
                    &item("palette", "Command Palette", Some("Cmd+K"))?,
                    &item("toggle-sidebar", "Toggle Sidebar", Some("Cmd+B"))?,
                    &line()?,
                    &Standard::fullscreen(app, Some("Enter Full Screen"))?,
                ],
            )?,
            &Submenu::with_id_and_items(
                app,
                WINDOW_SUBMENU_ID,
                "Window",
                true,
                &[
                    &Standard::minimize(app, None)?,
                    &Standard::maximize(app, Some("Zoom"))?,
                    &line()?,
                    &item("close-window", "Close Window", Some("Shift+Cmd+W"))?,
                ],
            )?,
            &Submenu::with_id_and_items(
                app,
                HELP_SUBMENU_ID,
                "Help",
                true,
                &[&item("guide", "Sangi Guide", None)?],
            )?,
        ],
    )
}

pub fn chosen(app: &AppHandle, event: MenuEvent) {
    let id = event.id().as_ref();
    let window = app.get_webview_window("main");
    match id {
        // The window saves its state when it closes, which ends the app
        "quit" | "close-window" => match window {
            Some(window) => _ = window.close(),
            None => app.exit(0),
        },
        "guide" => _ = crate::updates::open_external(GUIDE),
        id if FOR_PAGE.contains(&id) => {
            if let Some(window) = window {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            let _ = app.emit_to("main", "menu", id);
        }
        _ => {}
    }
}

/// WebKit slows the timers of a page nobody sees and puts its process to sleep, but this page
/// answers the agents. These settings of WebKit have no public name.
pub fn run_out_of_sight(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
    let _ = window.with_webview(|webview| unsafe {
        let view: &WKWebView = &*webview.inner().cast();
        let preferences = view.configuration().preferences();
        if preferences.respondsToSelector(sel!(_setHiddenPageDOMTimerThrottlingEnabled:)) {
            let _: () = msg_send![&preferences, _setHiddenPageDOMTimerThrottlingEnabled: false];
        }
        if preferences.respondsToSelector(sel!(_setPageVisibilityBasedProcessSuppressionEnabled:)) {
            let _: () =
                msg_send![&preferences, _setPageVisibilityBasedProcessSuppressionEnabled: false];
        }
    });
}

struct Activity(Retained<ProtocolObject<dyn NSObjectProtocol>>);
// SAFETY: it is only a token, and NSProcessInfo can be used from any thread.
unsafe impl Send for Activity {}

static ACTIVITY: Mutex<Option<Activity>> = Mutex::new(None);

/// While agents work, macOS must not slow down the app because its window is covered or hidden
/// (App Nap). The computer itself may still go to sleep.
pub fn set_working(working: bool) {
    let mut activity = ACTIVITY.lock().unwrap_or_else(|e| e.into_inner());
    if working == activity.is_some() {
        return;
    }
    let process = NSProcessInfo::processInfo();
    if let Some(Activity(done)) = activity.take() {
        unsafe { process.endActivity(&done) };
    } else {
        *activity = Some(Activity(process.beginActivityWithOptions_reason(
            NSActivityOptions::UserInitiatedAllowingIdleSystemSleep,
            ns_string!("Agents are working"),
        )));
    }
}

/// The app folder a program is in.
fn bundle(program: &Path) -> Option<&Path> {
    let app = program.parent()?.parent()?.parent()?;
    app.extension().is_some_and(|e| e == "app").then_some(app)
}

/// Starts Sangi again. Tauri does this too, but asks for a window behind those of other apps.
pub fn open_again() -> bool {
    let Ok(program) = std::env::current_exe() else { return false };
    let Some(app) = bundle(&program) else { return false };
    Command::new("/usr/bin/open").arg("-n").arg(app).status().is_ok_and(|s| s.success())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_app_a_program_belongs_to() {
        let app = "/Applications/Sangi-omp.app";
        let program = format!("{app}/Contents/MacOS/sangi-omp");
        assert_eq!(bundle(Path::new(&program)), Some(Path::new(app)));
        assert_eq!(bundle(Path::new("/src/target/debug/sangi-omp")), None);
    }

    #[test]
    fn typing_is_left_alone() {
        set_defaults();
        let defaults = NSUserDefaults::standardUserDefaults();
        let quotes = ns_string!("WebAutomaticQuoteSubstitutionEnabled");
        assert!(defaults.objectForKey(quotes).is_some() && !defaults.boolForKey(quotes));
    }

    #[test]
    fn an_activity_lasts_as_long_as_the_work() {
        for working in [true, true, false, false] {
            set_working(working);
            assert_eq!(ACTIVITY.lock().unwrap().is_some(), working);
        }
    }
}
