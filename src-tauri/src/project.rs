//! What a project tells its agents: its instructions file and what omp remembers about it.
use crate::workspace::main_checkout;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

/// omp reads one instructions file per folder: the first of these that exists.
const INSTRUCTION_FILES: [&str; 5] = [
    ".omp/AGENTS.md",
    ".claude/CLAUDE.md",
    ".agents/AGENTS.md",
    "AGENTS.md",
    "CLAUDE.md",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInstructions {
    /// Relative to the project, with forward slashes.
    pub path: String,
    pub content: String,
    pub exists: bool,
}

/// The instructions file omp uses in `cwd`, or where a new one belongs.
pub fn read_instructions(cwd: &str) -> Result<ProjectInstructions, String> {
    let root = Path::new(cwd);
    for path in INSTRUCTION_FILES {
        let file = root.join(path);
        if file.is_file() {
            return Ok(ProjectInstructions {
                path: path.to_string(),
                content: fs::read_to_string(&file)
                    .map_err(|e| format!("Could not read {path}: {e}"))?,
                exists: true,
            });
        }
    }
    Ok(ProjectInstructions {
        path: "AGENTS.md".to_string(),
        content: String::new(),
        exists: false,
    })
}

/// The main checkout when `cwd` is in a git worktree, else `cwd` itself.
pub async fn project_root(cwd: &str) -> String {
    main_checkout(cwd).await.unwrap_or_else(|| cwd.to_string())
}

/// Where omp keeps the lessons of the project at `cwd`, one bullet each.
fn lessons_file(agent_dir: &Path, cwd: &str) -> PathBuf {
    let scope = if cfg!(windows) { cwd.to_lowercase() } else { cwd.to_string() };
    let scope = scope.strip_prefix(['/', '\\']).unwrap_or(&scope);
    let name = scope.replace(['/', '\\', ':'], "-");
    agent_dir.join("memories").join(format!("--{name}--")).join("learned.md")
}

fn is_lesson(line: &str) -> bool {
    line.trim_start().starts_with("- ")
}

fn read_lines(file: &Path) -> Result<Vec<String>, String> {
    match fs::read_to_string(file) {
        Ok(text) => Ok(text.lines().map(String::from).collect()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(format!("Could not read the project's memory: {e}")),
    }
}

fn write_lines(file: &Path, lines: &[String]) -> Result<(), String> {
    let save = || -> std::io::Result<()> {
        if let Some(dir) = file.parent() {
            fs::create_dir_all(dir)?;
        }
        fs::write(file, lines.iter().map(|l| format!("{l}\n")).collect::<String>())
    };
    save().map_err(|e| format!("Could not save the project's memory: {e}"))
}

fn add_lesson(lines: &mut Vec<String>, line: String) {
    let at = lines.iter().position(|l| is_lesson(l)).unwrap_or(lines.len());
    lines.insert(at, line);
}

/// What omp remembers about a project, newest first.
pub fn read_memory(agent_dir: &Path, cwd: &str) -> Result<Vec<String>, String> {
    Ok(read_lines(&lessons_file(agent_dir, cwd))?
        .iter()
        .filter(|l| is_lesson(l))
        .map(|l| l.trim_start()[2..].trim().to_string())
        .collect())
}

/// Changes one lesson: `old` alone removes it, `new` alone adds one, both replace it.
/// The file is read again first, since a running session may have added to it.
pub fn update_memory(
    agent_dir: &Path,
    cwd: &str,
    old: Option<&str>,
    new: Option<&str>,
) -> Result<Vec<String>, String> {
    let file = lessons_file(agent_dir, cwd);
    let mut lines = read_lines(&file)?;
    let line = new
        .map(|text| text.split_whitespace().collect::<Vec<_>>().join(" "))
        .filter(|text| !text.is_empty())
        .map(|text| format!("- {text}"));
    let at = old.and_then(|old| {
        lines
            .iter()
            .position(|l| is_lesson(l) && l.trim_start()[2..].trim() == old)
    });
    if old.is_some() && at.is_none() {
        return Err("This memory has changed meanwhile. Reload and try again.".to_string());
    }
    match (at, line) {
        (Some(at), Some(line)) => lines[at] = line,
        (Some(at), None) => {
            lines.remove(at);
        }
        (None, Some(line)) if !lines.contains(&line) => add_lesson(&mut lines, line),
        (None, _) => {}
    }
    write_lines(&file, &lines)?;
    read_memory(agent_dir, cwd)
}

/// omp gives every folder its own memory, a worktree too. This hands the project's memory to
/// a worktree before a session starts there.
pub fn lend_memory(agent_dir: &Path, project: &str, worktree: &str) -> Result<(), String> {
    let lines = read_lines(&lessons_file(agent_dir, project))?;
    let file = lessons_file(agent_dir, worktree);
    if lines.is_empty() && !file.exists() {
        return Ok(());
    }
    write_lines(&file, &lines)?;
    write_lines(&file.with_extension("shared"), &lines)
}

/// Brings what was learned in a worktree since `lend_memory` back to the project.
pub fn collect_memory(agent_dir: &Path, project: &str, worktree: &str) -> Result<(), String> {
    let file = lessons_file(agent_dir, worktree);
    let shared = file.with_extension("shared");
    let lines = read_lines(&file)?;
    let known = read_lines(&shared)?;
    let target = lessons_file(agent_dir, project);
    let mut all = read_lines(&target)?;
    let learned: Vec<&String> = lines
        .iter()
        .filter(|l| is_lesson(l) && !known.contains(l) && !all.contains(l))
        .collect();
    if learned.is_empty() {
        return Ok(());
    }
    for line in learned.into_iter().rev().cloned().collect::<Vec<_>>() {
        add_lesson(&mut all, line);
    }
    write_lines(&target, &all)?;
    write_lines(&shared, &lines)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sangi_project_{name}_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn instructions_come_from_the_file_omp_reads() {
        let dir = temp("instructions");
        let cwd = dir.to_string_lossy().to_string();
        let none = read_instructions(&cwd).unwrap();
        assert_eq!((none.path.as_str(), none.exists), ("AGENTS.md", false));

        fs::write(dir.join("CLAUDE.md"), "claude").unwrap();
        assert_eq!(read_instructions(&cwd).unwrap().path, "CLAUDE.md");
        fs::write(dir.join("AGENTS.md"), "agents").unwrap();
        assert_eq!(read_instructions(&cwd).unwrap().content, "agents");
        fs::create_dir_all(dir.join(".omp")).unwrap();
        fs::write(dir.join(".omp/AGENTS.md"), "own").unwrap();
        let own = read_instructions(&cwd).unwrap();
        assert_eq!((own.path.as_str(), own.content.as_str()), (".omp/AGENTS.md", "own"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn memory_is_kept_per_project() {
        let dir = temp("memory");
        let a = "/work/app";
        assert!(lessons_file(&dir, a).ends_with("memories/--work-app--/learned.md"));
        if cfg!(windows) {
            assert_eq!(lessons_file(&dir, r"C:\Work\App"), lessons_file(&dir, "c:/work/app"));
            assert!(lessons_file(&dir, r"C:\Work").ends_with("--c--work--/learned.md"));
        }

        assert!(read_memory(&dir, a).unwrap().is_empty());
        update_memory(&dir, a, None, Some("Uses bun")).unwrap();
        let both = update_memory(&dir, a, None, Some("  Tests live\n in src ")).unwrap();
        assert_eq!(both, ["Tests live in src", "Uses bun"]);
        assert_eq!(update_memory(&dir, a, None, Some("Uses bun")).unwrap().len(), 2);
        let edited = update_memory(&dir, a, Some("Uses bun"), Some("Uses bun 1.3")).unwrap();
        assert_eq!(edited, ["Tests live in src", "Uses bun 1.3"]);
        assert!(update_memory(&dir, a, Some("Uses bun"), None).is_err());
        assert_eq!(update_memory(&dir, a, Some("Uses bun 1.3"), None).unwrap().len(), 1);
        assert!(read_memory(&dir, "/work/other").unwrap().is_empty());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_worktree_shares_the_memory_of_its_project() {
        let dir = temp("share");
        let (app, copy) = ("/work/app", "/work/app-wt");
        lend_memory(&dir, app, copy).unwrap();
        assert!(!lessons_file(&dir, copy).exists());

        update_memory(&dir, app, None, Some("Old")).unwrap();
        update_memory(&dir, app, None, Some("Kept")).unwrap();
        lend_memory(&dir, app, copy).unwrap();
        assert_eq!(read_memory(&dir, copy).unwrap(), ["Kept", "Old"]);

        // Removed from the project while the worktree still has it: it must stay gone
        update_memory(&dir, app, Some("Old"), None).unwrap();
        update_memory(&dir, copy, None, Some("First")).unwrap();
        update_memory(&dir, copy, None, Some("Second")).unwrap();
        collect_memory(&dir, app, copy).unwrap();
        collect_memory(&dir, app, copy).unwrap();
        assert_eq!(read_memory(&dir, app).unwrap(), ["Second", "First", "Kept"]);
        fs::remove_dir_all(&dir).unwrap();
    }
}
