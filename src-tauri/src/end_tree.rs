//! Ends programs on Windows together with all that they started.

use std::collections::HashMap;
use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, TerminateProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
};

/// A program, kept open so that no other one gets its number.
struct Ended {
    handle: HANDLE,
    began: u64,
}

impl Ended {
    /// Ends it. One that began before `after` has only the number of what was meant.
    fn end(pid: u32, after: u64) -> Option<Self> {
        // SAFETY: the handle is checked, closed once when this is dropped, and the times outlive the call.
        unsafe {
            let handle = OpenProcess(PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut this = Self { handle, began: 0 };
            let [mut began, mut rest @ ..] = [FILETIME::default(); 4];
            GetProcessTimes(handle, &mut began, &mut rest[0], &mut rest[1], &mut rest[2]).ok()?;
            this.began = u64::from(began.dwHighDateTime) << 32 | u64::from(began.dwLowDateTime);
            if this.began < after {
                return None;
            }
            let _ = TerminateProcess(handle, 1);
            Some(this)
        }
    }
}

impl Drop for Ended {
    fn drop(&mut self) {
        // SAFETY: opened by `end`, and closed nowhere else.
        let _ = unsafe { CloseHandle(self.handle) };
    }
}

/// All programs, each with the one that started it.
fn running() -> Vec<(u32, u32)> {
    let mut all = Vec::new();
    // SAFETY: the entry says how big it is, and the snapshot is closed after its last use.
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return all };
        let mut entry = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut more = Process32FirstW(snapshot, &mut entry);
        while more.is_ok() {
            all.push((entry.th32ProcessID, entry.th32ParentProcessID));
            more = Process32NextW(snapshot, &mut entry);
        }
        let _ = CloseHandle(snapshot);
    }
    all
}

/// Whoever started something is ended before it. `taskkill` goes the other way, and a script whose
/// command is ended first goes on with its next line.
pub fn end_trees(pids: impl IntoIterator<Item = u32>) {
    let mut ended: HashMap<u32, Ended> = pids.into_iter().filter_map(|pid| Some((pid, Ended::end(pid, 0)?))).collect();
    // Until nothing new turns up, as one can start another while it is being ended
    for _ in 0..20 {
        let before = ended.len();
        for (pid, parent) in running() {
            let Some(began) = ended.get(&parent).map(|p| p.began) else { continue };
            if !ended.contains_key(&pid) {
                ended.extend(Ended::end(pid, began).map(|this| (pid, this)));
            }
        }
        if ended.len() == before {
            break;
        }
    }
}
