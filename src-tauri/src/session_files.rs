//! What Sangi hands omp for one session: settings, the team's agents, and the lead's briefing.
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

/// Must match `identifier` in tauri.conf.json: the app's own data folder.
const APP_ID: &str = "com.sangi.omp";
const APPEND_FILE: &str = "APPEND_SYSTEM.md";
/// Left behind only when the app was killed. Another running copy may own newer ones.
const STALE: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const REFRESH: Duration = Duration::from_secs(60 * 60);

/// Folders of the sessions this copy of the app runs.
static LIVE: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);

fn with_live<T>(act: impl FnOnce(&mut HashSet<PathBuf>) -> T) -> T {
    act(LIVE.lock().unwrap_or_else(|e| e.into_inner()).get_or_insert_default())
}

/// An omp agent definition: `content` is its Markdown file.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionAgent {
    pub name: String,
    pub content: String,
}

fn safe_name(name: &str) -> String {
    name.chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-'))
        .collect()
}

fn sessions_dir() -> PathBuf {
    #[cfg(test)]
    if let Some(dir)=std::env::var_os("SANGI_TEST_WORKER"){return PathBuf::from(dir).join("sessions");}
    dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join(APP_ID)
        .join("sessions")
}

/// omp reads these files again whenever it starts an agent, so they last as long as the session.
fn session_dir(instance_id: &str) -> PathBuf {
    sessions_dir().join(safe_name(instance_id))
}

pub fn remove(instance_id: &str) {
    if !safe_name(instance_id).is_empty() {
        let dir = session_dir(instance_id);
        with_live(|live| live.remove(&dir));
        let _ = fs::remove_dir_all(dir);
    }
}

/// Keeps the folders of long sessions from looking stale to another copy of the app.
pub fn keep_fresh() {
    std::thread::spawn(|| loop {
        std::thread::sleep(REFRESH);
        with_live(|live| live.iter().for_each(|dir| touch(dir)));
    });
}

/// A folder's time changes when a file is added to it.
fn touch(dir: &Path) {
    let marker = dir.join(".running");
    let _ = fs::remove_file(&marker);
    let _ = fs::write(marker, "");
}

pub fn remove_stale() {
    for entry in fs::read_dir(sessions_dir()).into_iter().flatten().flatten() {
        let age = entry.metadata().and_then(|m| m.modified()).map(|t| t.elapsed());
        if matches!(age, Ok(Ok(age)) if age > STALE) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

/// A line that has omp load the user's own addition to its system prompt, which it skips once it is
/// given a briefing. Not a copy: files it imports are found next to it.
fn own_append_prompt(cwd: &Path, agent_dir: Option<&Path>) -> Option<String> {
    let file = [Some(cwd.join(".omp")), agent_dir.map(Path::to_path_buf)]
        .into_iter()
        .flatten()
        .map(|dir| dir.join(APPEND_FILE))
        .find(|file| file.is_file())?;
    if fs::read_to_string(&file).is_ok_and(|text| text.trim().is_empty()) {
        return None;
    }
    let path = file.to_string_lossy().replace("\\\\?\\", "").replace('\\', "/");
    Some(format!("@{}", path.replace(' ', "\\ ")))
}

/// Writes a session's files and returns the omp arguments that load them.
pub fn write(
    instance_id: &str,
    cwd: &Path,
    agent_dir: Option<&Path>,
    overlay: Option<&str>,
    agents: &[SessionAgent],
    brief: Option<&str>,
) -> io::Result<Vec<String>> {
    let dir = session_dir(instance_id);
    let args = write_in(&dir, cwd, agent_dir, overlay, agents, brief)?;
    if !args.is_empty() {
        with_live(|live| live.insert(dir));
    }
    Ok(args)
}

fn write_agents(dir: &Path, agents: &[SessionAgent]) -> io::Result<()> {
    for agent in agents {
        let file = dir.join("agents").join(format!("{}.md", safe_name(&agent.name)));
        fs::write(file, &agent.content)?;
    }
    Ok(())
}

/// Changes the agents of a running session, which omp reads each time it starts one.
pub fn update_agents(instance_id: &str, agents: &[SessionAgent]) -> io::Result<()> {
    let dir = session_dir(instance_id);
    if !with_live(|live| live.contains(&dir)) {
        return Ok(());
    }
    write_agents(&dir, agents)
}

fn write_in(
    dir: &Path,
    cwd: &Path,
    agent_dir: Option<&Path>,
    overlay: Option<&str>,
    agents: &[SessionAgent],
    brief: Option<&str>,
) -> io::Result<Vec<String>> {
    let mut args = Vec::new();
    let mut add = |flag: &str, path: &Path| {
        args.extend([flag.to_string(), path.to_string_lossy().to_string()]);
    };
    if let Some(overlay) = overlay.filter(|s| !s.trim().is_empty()) {
        fs::create_dir_all(dir)?;
        let file = dir.join("settings.yml");
        fs::write(&file, overlay)?;
        add("--config", &file);
    }
    if !agents.is_empty() {
        fs::create_dir_all(dir.join("agents"))?;
        write_agents(dir, agents)?;
        add("--extension", dir);
    }
    if let Some(brief) = brief.filter(|s| !s.trim().is_empty()) {
        fs::create_dir_all(dir)?;
        let file = dir.join("team.md");
        let own = own_append_prompt(cwd, agent_dir).map(|line| format!("{line}\n\n"));
        fs::write(&file, format!("{}{brief}", own.unwrap_or_default()))?;
        add("--append-system-prompt", &file);
    }
    Ok(args)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sangi_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn writes_only_what_a_session_needs() {
        let root = temp("files");
        let dir = root.join("tab");
        let nothing = write_in(&dir, &root, None, Some(" "), &[], None).unwrap();
        assert!(nothing.is_empty() && !dir.exists());

        let agent = SessionAgent { name: "../Qa Manager".into(), content: "qa".into() };
        let args = write_in(&dir, &root, None, Some("{}"), &[agent], Some("team")).unwrap();
        let flags: Vec<&str> = args.iter().step_by(2).map(String::as_str).collect();
        assert_eq!(flags, ["--config", "--extension", "--append-system-prompt"]);
        assert_eq!(fs::read_to_string(dir.join("agents/QaManager.md")).unwrap(), "qa");
        assert_eq!(fs::read_to_string(dir.join("team.md")).unwrap(), "team");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn changes_the_agents_of_a_running_session_only() {
        let id = format!("test_update_{}", std::process::id());
        let agent = |content: &str| [SessionAgent { name: "Coder".into(), content: content.into() }];
        let dir = session_dir(&id);
        update_agents(&id, &agent("new")).unwrap();
        assert!(!dir.exists());

        with_live(|live| live.insert(dir.clone()));
        fs::create_dir_all(dir.join("agents")).unwrap();
        write_agents(&dir, &agent("old")).unwrap();
        update_agents(&id, &agent("new")).unwrap();
        assert_eq!(fs::read_to_string(dir.join("agents/Coder.md")).unwrap(), "new");
        with_live(|live| live.remove(&dir));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn keeps_the_users_own_system_prompt_addition() {
        let root = temp("append");
        let (project, home) = (root.join("project"), root.join("home"));
        fs::create_dir_all(project.join(".omp")).unwrap();
        fs::create_dir_all(&home).unwrap();
        let brief = |project: &Path| {
            write_in(&root.join("tab"), project, Some(&home), None, &[], Some("team")).unwrap();
            fs::read_to_string(root.join("tab/team.md")).unwrap()
        };
        assert_eq!(brief(&project), "team");
        fs::write(home.join(APPEND_FILE), " \n").unwrap();
        assert_eq!(brief(&project), "team");
        fs::write(home.join(APPEND_FILE), "mine\n").unwrap();
        let import = |dir: &Path| {
            let path = dir.join(APPEND_FILE).to_string_lossy().replace('\\', "/").replace(' ', "\\ ");
            format!("@{path}\n\nteam")
        };
        assert_eq!(brief(&project), import(&home));
        fs::write(project.join(".omp").join(APPEND_FILE), "project").unwrap();
        assert_eq!(brief(&project), import(&project.join(".omp")));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_running_session_does_not_look_stale() {
        let dir = temp("fresh");
        touch(&dir);
        let before = fs::metadata(&dir).unwrap().modified().unwrap();
        std::thread::sleep(Duration::from_millis(30));
        touch(&dir);
        assert!(fs::metadata(&dir).unwrap().modified().unwrap() > before);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_instance_id_cannot_leave_the_sessions_folder() {
        assert_eq!(session_dir("../../tab_x-1"), sessions_dir().join("tab_x-1"));
    }
}
