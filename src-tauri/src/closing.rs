//! Sangi has a hidden window that brings its event loop messages from other threads. While the
//! real window is minimised, Windows can name the hidden one as the main window, and a program
//! that wants to close Sangi then closes that one. The app would go on without a window and never
//! end, so what asks it to close is passed on to the real one.

use tauri::{AppHandle, Manager};
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowExW, GetWindowThreadProcessId, PostMessageW, WM_CLOSE,
};

const HIDDEN: PCWSTR = w!("Tao Thread Event Target");
const ID: usize = 0x5347;

unsafe extern "system" fn pass_on(
    window: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _: usize,
    main: usize,
) -> LRESULT {
    if message == WM_CLOSE {
        let _ = PostMessageW(Some(HWND(main as _)), WM_CLOSE, WPARAM(0), LPARAM(0));
        return LRESULT(0);
    }
    DefSubclassProc(window, message, wparam, lparam)
}

/// Has to run on the main thread, which the windows belong to.
pub fn watch(app: &AppHandle) {
    let Some(main) = app.get_webview_window("main").and_then(|w| w.hwnd().ok()) else {
        return;
    };
    unsafe {
        let thread = GetWindowThreadProcessId(HWND(main.0 as _), None);
        let mut hidden = None;
        // Other apps made the same way have one too
        while let Ok(next) = FindWindowExW(None, hidden, HIDDEN, None) {
            if GetWindowThreadProcessId(next, None) == thread {
                let _ = SetWindowSubclass(next, Some(pass_on), ID, main.0 as usize);
            }
            hidden = Some(next);
        }
    }
}
