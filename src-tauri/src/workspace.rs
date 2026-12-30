use crate::user_env;
use icu_normalizer::ComposingNormalizerBorrowed;
use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use tokio::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFileEntry {
    pub relative_path: String,
    pub name: String,
    pub is_dir: bool,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContentResult {
    pub relative_path: String,
    pub content: String,
    pub line_count: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileChange {
    pub path: String,
    pub status: String,
    pub staged: bool,
    pub unstaged: bool,
    pub additions: usize,
    pub deletions: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitSummary {
    pub sha: String,
    pub subject: String,
    pub author: String,
    pub relative_time: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchInfo {
    pub name: String,
    pub current: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusResult {
    pub is_git_repo: bool,
    pub branch: Option<String>,
    pub ahead: usize,
    pub behind: usize,
    pub files: Vec<GitFileChange>,
    /// Why git could not answer. None when this is simply not a repository.
    pub error: Option<String>,
}

/// Every key typed searches again, so a folder without end must not hold it up.
const MOST_VISITED: usize = 200_000;

/// As people type it: without regard to case, and an accent is part of its letter. The Mac's own
/// apps store the two apart in file names.
fn searchable(text: &str) -> String {
    ComposingNormalizerBorrowed::new_nfc().normalize(text).to_lowercase()
}

pub fn search_workspace_files(
    cwd: &str,
    query: &str,
    limit: usize,
) -> Result<Vec<WorkspaceFileEntry>, String> {
    let home = dirs::home_dir().filter(|_| cfg!(target_os = "macos"));
    search_files(cwd, query, limit, home.as_deref(), MOST_VISITED)
}

/// `home` is a Mac's home folder. Looking into some folders there makes macOS ask for permission,
/// and none of them holds projects.
fn search_files(
    cwd: &str,
    query: &str,
    limit: usize,
    home: Option<&Path>,
    most_visited: usize,
) -> Result<Vec<WorkspaceFileEntry>, String> {
    let root = PathBuf::from(cwd);
    if !root.exists() {
        return Err(format!("Workspace directory does not exist: {}", cwd));
    }
    let in_home = home.is_some_and(|home| match (home.canonicalize(), root.canonicalize()) {
        (Ok(home), Ok(root)) => home == root,
        _ => false,
    });

    let q = searchable(query.trim());
    let mut results: Vec<(i32, WorkspaceFileEntry)> = Vec::new();

    let walker = WalkBuilder::new(&root)
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .max_depth(Some(if in_home { 4 } else { 8 }))
        .filter_entry(move |e| {
            let name = e.file_name().to_string_lossy();
            if in_home
                && e.depth() == 1
                && ["Library", "Applications", ".Trash", "Pictures", "Movies", "Music"]
                    .contains(&name.as_ref())
            {
                return false;
            }
            name != ".git"
                && name != ".DS_Store"
                && name != "node_modules"
                && name != "target"
                && name != ".next"
                && name != "dist"
                && name != ".turbo"
        })
        .build();

    for entry in walker.take(most_visited).flatten() {
        let path = entry.path();
        if path == root {
            continue;
        }
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        if is_dir {
            continue;
        }
        let Ok(rel) = path.strip_prefix(&root) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| rel_str.clone());

        let score = if q.is_empty() {
            0
        } else {
            fuzzy_score(&searchable(&rel_str), &searchable(&name), &q)
        };

        if !q.is_empty() && score < 0 {
            continue;
        }

        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        results.push((
            score,
            WorkspaceFileEntry {
                relative_path: rel_str,
                name,
                is_dir: false,
                size,
            },
        ));

        if q.is_empty() && results.len() >= limit * 4 {
            break;
        }
    }

    results.sort_by(|a, b| {
        b.0.cmp(&a.0)
            .then_with(|| a.1.relative_path.cmp(&b.1.relative_path))
    });
    Ok(results.into_iter().take(limit).map(|(_, e)| e).collect())
}

fn fuzzy_score(path: &str, name: &str, query: &str) -> i32 {
    if name == query {
        return 1000;
    }
    if name.starts_with(query) {
        return 800 - name.len() as i32;
    }
    if name.contains(query) {
        return 600 - name.len() as i32;
    }
    if path.contains(query) {
        return 400 - path.len() as i32;
    }
    // Subsequence match
    let mut qi = query.chars().peekable();
    for ch in path.chars() {
        if qi.peek() == Some(&ch) {
            qi.next();
            if qi.peek().is_none() {
                return 100 - path.len() as i32;
            }
        }
    }
    -1
}

pub fn read_workspace_file(cwd: &str, relative_path: &str) -> Result<FileContentResult, String> {
    let root = PathBuf::from(cwd)
        .canonicalize()
        .map_err(|e| format!("Invalid workspace path: {}", e))?;
    let target = root.join(relative_path);
    let canonical = target
        .canonicalize()
        .map_err(|e| format!("Failed to resolve file `{}`: {}", relative_path, e))?;

    if !canonical.starts_with(&root) {
        return Err("Refusing to read path outside workspace root".to_string());
    }

    let bytes = fs::read(&canonical).map_err(|e| format!("Failed reading file: {}", e))?;
    let max_bytes = 256 * 1024;
    let truncated = bytes.len() > max_bytes;
    let slice = if truncated {
        &bytes[..max_bytes]
    } else {
        &bytes[..]
    };
    let content = String::from_utf8_lossy(slice).to_string();
    let line_count = content.lines().count();

    Ok(FileContentResult {
        relative_path: relative_path.replace('\\', "/"),
        content,
        line_count,
        truncated,
    })
}

/// Apple's `/usr/bin/git` is only a stand-in until its command line tools are there. Starting it
/// then opens a dialog that offers to install them, so it is asked first whether they are.
#[cfg(target_os = "macos")]
async fn git_program() -> Option<PathBuf> {
    static FOUND: std::sync::Mutex<Option<PathBuf>> = std::sync::Mutex::new(None);
    let known = FOUND.lock().ok().and_then(|found| found.clone());
    if known.is_some() {
        return known;
    }
    let mut found = first_git().await;
    if found.is_none() {
        // It may be in a folder that only the user's shell knows
        user_env::ready().await;
        found = first_git().await;
    }
    if let (Some(git), Ok(mut known)) = (&found, FOUND.lock()) {
        *known = Some(git.clone());
    }
    found
}

#[cfg(target_os = "macos")]
async fn first_git() -> Option<PathBuf> {
    for dir in std::env::split_paths(&user_env::child_path()) {
        let git = dir.join("git");
        if git.is_file() && (git != Path::new("/usr/bin/git") || apple_tools_have_git().await) {
            return Some(git);
        }
    }
    None
}

#[cfg(target_os = "macos")]
async fn apple_tools_have_git() -> bool {
    let Ok(out) = Command::new("/usr/bin/xcode-select").arg("-p").output().await else {
        return false;
    };
    let folder = String::from_utf8_lossy(&out.stdout).trim().to_string();
    out.status.success() && Path::new(&folder).join("usr/bin/git").is_file()
}

#[cfg(not(target_os = "macos"))]
async fn git_program() -> Option<PathBuf> {
    Some("git".into())
}

fn no_git() -> String {
    if cfg!(target_os = "macos") {
        "Git is not installed. Open Terminal and run \"xcode-select --install\", or install Git with \
         Homebrew. Then try again."
    } else {
        "Git is not installed. Install it, then close Sangi and open it again."
    }
    .to_string()
}

async fn git_command(cwd: &Path) -> Result<Command, String> {
    if !cwd.is_dir() {
        return Err(format!("The folder {} does not exist.", cwd.display()));
    }
    let mut cmd = Command::new(git_program().await.ok_or_else(no_git)?);
    // Names in a diff as they are, not as octal numbers, and always as `git status` gives them
    for setting in ["core.quotePath", "diff.relative", "diff.noprefix", "diff.mnemonicPrefix"] {
        cmd.args(["-c", &format!("{setting}=false")]);
    }
    cmd.current_dir(cwd);
    user_env::apply(&mut cmd);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    Ok(cmd)
}

async fn git_output(cmd: &mut Command) -> Result<String, String> {
    let output = cmd.output().await.map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            no_git()
        } else {
            format!("Failed to invoke git: {}", e)
        }
    })?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(stderr);
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

async fn run_git(cwd: &Path, args: &[&str]) -> Result<String, String> {
    git_output(git_command(cwd).await?.args(args)).await
}

/// Names a file as `git status` does: from the top of the repository, which can be above the
/// project, and with [ ] and * as plain characters.
fn at_top(path: &str) -> String {
    format!(":(top,literal){path}")
}

/// The folder that the paths of `git status` start from.
async fn top_level(cwd: &Path) -> Result<PathBuf, String> {
    let top = run_git(cwd, &["rev-parse", "--show-toplevel"]).await?;
    Ok(PathBuf::from(top.trim_end_matches(['\r', '\n'])))
}

pub async fn get_git_status(cwd: &str) -> GitStatusResult {
    let none = |error| GitStatusResult {
        is_git_repo: false,
        branch: None,
        ahead: 0,
        behind: 0,
        files: Vec::new(),
        error,
    };
    let root = PathBuf::from(cwd);
    if !root.exists() {
        return none(None);
    }

    let status = async {
        let mut cmd = git_command(&root).await?;
        // In English, as some of its words are looked for below
        cmd.env("LC_ALL", "C").args(["status", "--porcelain=v1", "-b", "-z"]);
        git_output(&mut cmd).await
    };
    let porcelain = match status.await {
        Ok(text) => text,
        Err(err) => {
            let plain_folder = ["not a git repository", "must be run in a work tree"]
                .iter()
                .any(|reason| err.contains(reason));
            return none((!plain_folder).then_some(err));
        }
    };

    let mut branch: Option<String> = None;
    let mut ahead = 0usize;
    let mut behind = 0usize;
    let mut files = Vec::new();

    let mut fields = porcelain.split('\0');
    while let Some(line) = fields.next() {
        if let Some(rest) = line.strip_prefix("## ") {
            let branch_part = rest.split("...").next().unwrap_or(rest).trim();
            if !branch_part.is_empty() && branch_part != "HEAD (no branch)" {
                branch = Some(
                    branch_part
                        .strip_prefix("No commits yet on ")
                        .unwrap_or(branch_part)
                        .to_string(),
                );
            }
            if let Some(bracket_start) = rest.find('[') {
                let meta = &rest[bracket_start..];
                if let Some(a) = extract_number_after(meta, "ahead ") {
                    ahead = a;
                }
                if let Some(b) = extract_number_after(meta, "behind ") {
                    behind = b;
                }
            }
            continue;
        }

        if line.len() < 4 {
            continue;
        }
        let x = line.chars().next().unwrap_or(' ');
        let y = line.chars().nth(1).unwrap_or(' ');
        let path = line[3..].to_string();
        if [x, y].iter().any(|c| matches!(c, 'R' | 'C')) {
            // Its old name follows
            fields.next();
        }

        let (status, staged, unstaged) = if x == '?' && y == '?' {
            ("untracked".to_string(), false, true)
        } else if x == 'A' || y == 'A' {
            ("added".to_string(), x == 'A', y != ' ')
        } else if x == 'D' || y == 'D' {
            ("deleted".to_string(), x == 'D', y == 'D')
        } else if x == 'R' || y == 'R' {
            ("renamed".to_string(), x == 'R', y != ' ')
        } else {
            ("modified".to_string(), x != ' ' && x != '?', y != ' ')
        };

        files.push(GitFileChange {
            path,
            status,
            staged,
            unstaged,
            additions: 0,
            deletions: 0,
        });
    }

    // Populate diff numstat for tracked files
    if let Ok(numstat) = run_git(&root, &["diff", "HEAD", "--numstat", "-z"]).await {
        for (path, additions, deletions) in parse_numstat(&numstat) {
            if let Some(entry) = files.iter_mut().find(|f| f.path == path) {
                entry.additions = additions;
                entry.deletions = deletions;
            }
        }
    }

    GitStatusResult {
        is_git_repo: true,
        branch,
        ahead,
        behind,
        files,
        error: None,
    }
}

/// The path, added and deleted lines of each file in the output of `git diff --numstat -z`.
fn parse_numstat(text: &str) -> Vec<(String, usize, usize)> {
    let mut fields = text.split('\0');
    let mut files = Vec::new();
    while let Some(field) = fields.next() {
        let mut parts = field.splitn(3, '\t');
        let (Some(add), Some(del), Some(path)) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        // A renamed file has its old and its new name in fields of their own
        let path = if path.is_empty() { fields.nth(1).unwrap_or_default() } else { path };
        files.push((path.to_string(), add.parse().unwrap_or(0), del.parse().unwrap_or(0)));
    }
    files
}

fn extract_number_after(haystack: &str, needle: &str) -> Option<usize> {
    let idx = haystack.find(needle)?;
    let tail = &haystack[idx + needle.len()..];
    let digits: String = tail.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

/// A unified diff for a text file git does not track yet.
fn new_file_diff(root: &Path, path: &str) -> Option<String> {
    let content = fs::read_to_string(root.join(path)).ok()?;
    let mut diff = format!(
        "diff --git a/{path} b/{path}\nnew file mode 100644\n--- /dev/null\n+++ b/{path}\n@@ -0,0 +1,{} @@\n",
        content.lines().count()
    );
    for line in content.lines() {
        diff.push('+');
        diff.push_str(line);
        diff.push('\n');
    }
    Some(diff)
}

pub async fn get_git_diff(cwd: &str, file_path: Option<String>) -> Result<String, String> {
    let root = PathBuf::from(cwd);
    if !root.exists() {
        return Err("Workspace does not exist".to_string());
    }

    if let Some(fp) = file_path.as_deref().filter(|s| !s.trim().is_empty()) {
        let file = at_top(fp);
        // Try diff against HEAD first
        if let Ok(diff) = run_git(&root, &["diff", "HEAD", "--", &file]).await {
            if !diff.trim().is_empty() {
                return Ok(diff);
            }
        }
        // Fallback: unstaged diff
        if let Ok(diff) = run_git(&root, &["diff", "--", &file]).await {
            if !diff.trim().is_empty() {
                return Ok(diff);
            }
        }
        // Fallback: untracked new file, or a folder of them
        let top = top_level(&root).await?;
        if !fp.ends_with('/') {
            return Ok(new_file_diff(&top, fp).unwrap_or_default());
        }
        let new_files = untracked_files(&top, &file).await?;
        return Ok(new_files.iter().take(100).filter_map(|path| new_file_diff(&top, path)).collect());
    }

    // Full repo diff
    match run_git(&root, &["diff", "HEAD"]).await {
        Ok(d) => Ok(d),
        Err(_) => run_git(&root, &["diff"]).await.or_else(|_| Ok(String::new())),
    }
}

pub fn write_workspace_file(
    cwd: &str,
    relative_path: &str,
    content: &str,
) -> Result<(), String> {
    let root = PathBuf::from(cwd)
        .canonicalize()
        .map_err(|e| format!("Invalid workspace path: {}", e))?;

    let rel = PathBuf::from(relative_path);
    // Also "\x" and "C:x" on Windows, which are not absolute but lead out of the root
    if rel.components().any(|c| {
        !matches!(
            c,
            std::path::Component::Normal(_) | std::path::Component::CurDir
        )
    }) {
        return Err("Refusing to write outside workspace root".to_string());
    }

    let target = root.join(rel);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating parent directories: {}", e))?;
    }
    fs::write(&target, content).map_err(|e| format!("Failed writing file: {}", e))?;
    Ok(())
}

pub async fn git_stage_file(cwd: &str, file_path: &str) -> Result<(), String> {
    run_git(Path::new(cwd), &["add", "--", &at_top(file_path)]).await?;
    Ok(())
}

pub async fn git_unstage_file(cwd: &str, file_path: &str) -> Result<(), String> {
    let root = Path::new(cwd);
    let mut names = vec![at_top(file_path)];
    // A renamed file is two changes, and its old name is not to stay behind as deleted
    let renamed = ["diff", "--cached", "--name-status", "--diff-filter=R", "-z", "HEAD"];
    if let Ok(out) = run_git(root, &renamed).await {
        let fields: Vec<&str> = out.split('\0').collect();
        names.extend(fields.chunks_exact(3).filter(|f| f[2] == file_path).map(|f| at_top(f[1])));
    }
    let with_names = |args: &[&'static str]| {
        args.iter().copied().chain(names.iter().map(String::as_str)).collect::<Vec<_>>()
    };
    if run_git(root, &with_names(&["reset", "HEAD", "--"])).await.is_err() {
        run_git(root, &with_names(&["rm", "--cached", "--"])).await?;
    }
    Ok(())
}

pub async fn git_stage_all(cwd: &str) -> Result<(), String> {
    run_git(Path::new(cwd), &["add", "-A"]).await?;
    Ok(())
}

pub async fn git_discard_file(cwd: &str, file_path: &str, untracked: bool) -> Result<(), String> {
    let root = Path::new(cwd);
    let file = at_top(file_path);
    if untracked {
        // Git leaves alone what it ignores and other repositories
        let removed = run_git(root, &["clean", "-f", "-d", "--", &file]).await?;
        if removed.is_empty() || !untracked_files(root, &file).await?.is_empty() {
            return Err(format!(
                "Not all of {file_path} was deleted. It may be gone already, or hold a repository of its own."
            ));
        }
        return Ok(());
    }
    run_git(root, &["checkout", "--", &file]).await?;
    Ok(())
}

pub async fn git_commit(cwd: &str, message: &str) -> Result<String, String> {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err("Commit message cannot be empty".to_string());
    }
    run_git(Path::new(cwd), &["commit", "-m", trimmed]).await
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitWorktreeInfo {
    pub path: String,
    pub head: Option<String>,
    pub branch: Option<String>,
    pub is_main: bool,
    pub is_bare: bool,
}

pub async fn git_list_worktrees(cwd: &str) -> Result<Vec<GitWorktreeInfo>, String> {
    let out = run_git(Path::new(cwd), &["worktree", "list", "--porcelain"]).await?;
    let mut result = Vec::new();
    let mut cur_path: Option<String> = None;
    let mut cur_head: Option<String> = None;
    let mut cur_branch: Option<String> = None;
    let mut cur_bare = false;

    for line in out.lines().chain(std::iter::once("")) {
        if line.trim().is_empty() {
            if let Some(p) = cur_path.take() {
                result.push(GitWorktreeInfo {
                    path: p,
                    head: cur_head.take(),
                    branch: cur_branch.take(),
                    is_main: result.is_empty(),
                    is_bare: cur_bare,
                });
                cur_bare = false;
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("worktree ") {
            cur_path = Some(rest.trim().to_string());
        } else if let Some(rest) = line.strip_prefix("HEAD ") {
            cur_head = Some(rest.trim().chars().take(8).collect());
        } else if let Some(rest) = line.strip_prefix("branch ") {
            cur_branch = Some(
                rest.trim()
                    .strip_prefix("refs/heads/")
                    .unwrap_or(rest.trim())
                    .to_string(),
            );
        } else if line.trim() == "bare" {
            cur_bare = true;
        }
    }

    Ok(result)
}

pub async fn git_create_worktree(
    cwd: &str,
    branch_name: &str,
    custom_dir: Option<String>,
    base: Option<String>,
) -> Result<String, String> {
    let safe_branch: String = branch_name
        .trim()
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || matches!(c, '-' | '_' | '/' | '.') {
                c
            } else {
                '-'
            }
        })
        .collect();
    if safe_branch.is_empty() {
        return Err("Branch name cannot be empty".to_string());
    }

    let root = PathBuf::from(cwd);
    let target_path = if let Some(dir) = custom_dir.filter(|s| !s.trim().is_empty()) {
        PathBuf::from(dir)
    } else {
        let repo_name = root
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "repo".to_string());
        let slug = safe_branch.replace('/', "-");
        let parent = root.parent().unwrap_or(&root);
        parent.join(format!("{}-wt-{}", repo_name, slug))
    };

    let target_str = target_path.to_string_lossy().to_string();
    // Try creating new branch first; if branch already exists, check it out directly
    let mut args = vec!["worktree", "add", "-b", &safe_branch, &target_str];
    let base = base.filter(|b| !b.trim().is_empty());
    args.extend(base.as_deref());
    if run_git(&root, &args).await.is_err() {
        run_git(&root, &["worktree", "add", &target_str, &safe_branch]).await?;
    } else if let Some(base) = base.as_deref() {
        let start = run_git(&target_path, &["rev-parse", "HEAD"]).await?;
        for (key, value) in [("sangiStart", start.trim()), ("sangiBase", base)] {
            run_git(&root, &["config", &format!("branch.{safe_branch}.{key}"), value]).await?;
        }
    }

    Ok(target_str)
}

pub async fn git_remove_worktree(cwd: &str, worktree_path: &str, force: bool) -> Result<(), String> {
    let args: Vec<&str> = if force {
        vec!["worktree", "remove", "--force", worktree_path]
    } else {
        vec!["worktree", "remove", worktree_path]
    };
    run_git(Path::new(cwd), &args).await?;
    Ok(())
}

/// What a worktree session changed since its branch left the main checkout.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeReview {
    pub path: String,
    pub branch: Option<String>,
    pub main_path: String,
    pub main_branch: Option<String>,
    pub files: Vec<GitFileChange>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeMergeResult {
    pub merged: bool,
    /// Files both sides changed; the merge was undone when there are any.
    pub conflicts: Vec<String>,
}

struct WorktreePair {
    root: PathBuf,
    own: GitWorktreeInfo,
    main: GitWorktreeInfo,
}

/// The worktree `cwd` is in and the main checkout, or None when `cwd` is not in a linked worktree.
async fn worktree_pair(cwd: &str) -> Result<Option<WorktreePair>, String> {
    let root = top_level(Path::new(cwd)).await?;
    let same = |path: &str| match (PathBuf::from(path).canonicalize(), root.canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => Path::new(path) == root,
    };
    let mut worktrees = git_list_worktrees(cwd).await?.into_iter();
    let Some(main) = worktrees.next() else {
        return Ok(None);
    };
    if main.is_bare || same(&main.path) {
        return Ok(None);
    }
    Ok(worktrees
        .find(|w| same(&w.path))
        .map(|own| WorktreePair { root, own, main }))
}

/// The main checkout's folder when `cwd` is in a linked worktree.
pub async fn main_checkout(cwd: &str) -> Option<String> {
    let pair = worktree_pair(cwd).await.ok()??;
    // The app compares it with folders the system picker returned
    let path = PathBuf::from(pair.main.path);
    Some(path.components().collect::<PathBuf>().to_string_lossy().to_string())
}

/// The commit a worktree was started from, and the branch it belongs to, when the user chose one.
async fn chosen_base(pair: &WorktreePair) -> Option<(String, String)> {
    let branch = pair.own.branch.as_deref()?;
    let start = run_git(&pair.root, &["config", &format!("branch.{branch}.sangiStart")]).await.ok()?;
    let base = run_git(&pair.root, &["config", &format!("branch.{branch}.sangiBase")]).await.ok()?;
    Some((start.trim().to_string(), base.trim().to_string()))
}

async fn worktree_base(pair: &WorktreePair) -> Result<String, String> {
    let main_head = run_git(Path::new(&pair.main.path), &["rev-parse", "HEAD"]).await?;
    let mut args = vec!["merge-base", "HEAD", main_head.trim()];
    let chosen = chosen_base(pair).await;
    // The latest commit the worktree has from either of them
    args.extend(chosen.as_ref().map(|(start, _)| start.as_str()));
    let base = run_git(&pair.root, &args).await?;
    Ok(base.trim().to_string())
}

async fn untracked_files(root: &Path, within: &str) -> Result<Vec<String>, String> {
    let out = run_git(root, &["ls-files", "--others", "--exclude-standard", "-z", "--", within]).await?;
    Ok(out.split('\0').filter(|p| !p.is_empty()).map(String::from).collect())
}

pub async fn worktree_review(cwd: &str) -> Result<Option<WorktreeReview>, String> {
    let Some(pair) = worktree_pair(cwd).await? else {
        return Ok(None);
    };
    let base = worktree_base(&pair).await?;
    let numstat = run_git(&pair.root, &["diff", "--numstat", "--no-renames", "-z", &base]).await?;
    let mut files: Vec<GitFileChange> = parse_numstat(&numstat)
        .into_iter()
        .map(|(path, additions, deletions)| GitFileChange {
            path,
            status: "modified".to_string(),
            staged: false,
            unstaged: false,
            additions,
            deletions,
        })
        .collect();
    for path in untracked_files(&pair.root, ".").await? {
        let additions = fs::read_to_string(pair.root.join(&path))
            .map(|text| text.lines().count())
            .unwrap_or(0);
        files.push(GitFileChange {
            path,
            status: "untracked".to_string(),
            staged: false,
            unstaged: true,
            additions,
            deletions: 0,
        });
    }
    Ok(Some(WorktreeReview {
        path: pair.own.path,
        branch: pair.own.branch,
        main_path: pair.main.path,
        main_branch: pair.main.branch,
        files,
    }))
}

/// Everything a worktree changed since it left the main checkout, committed or not.
pub async fn worktree_diff(cwd: &str) -> Result<String, String> {
    let pair = worktree_pair(cwd).await?.ok_or("This folder is not a worktree")?;
    let base = worktree_base(&pair).await?;
    let mut diff = run_git(&pair.root, &["diff", "--no-renames", &base]).await?;
    for path in untracked_files(&pair.root, ".").await? {
        diff.push_str(&new_file_diff(&pair.root, &path).unwrap_or_default());
    }
    Ok(diff)
}

/// Commits what is left in the worktree and merges its branch into the main checkout.
/// The main checkout ends up either merged or exactly as it was.
pub async fn worktree_merge(cwd: &str, message: &str) -> Result<WorktreeMergeResult, String> {
    let pair = worktree_pair(cwd).await?.ok_or("This folder is not a worktree")?;
    let main = Path::new(&pair.main.path);
    let merging = |root: PathBuf| async move {
        run_git(&root, &["rev-parse", "-q", "--verify", "MERGE_HEAD"]).await.is_ok()
    };
    if merging(main.to_path_buf()).await {
        return Err(format!("{} is in the middle of another merge. Finish that first.", pair.main.path));
    }
    if let Some((start, base)) = chosen_base(&pair).await {
        let elsewhere = pair.main.branch.as_deref() != Some(base.as_str());
        if elsewhere && run_git(main, &["merge-base", "--is-ancestor", &start, "HEAD"]).await.is_err() {
            return Err(format!(
                "This session started from {base}, and its commits are not all in {} yet. Switch {} to {base} first.",
                pair.main.branch.as_deref().unwrap_or("the main checkout"),
                pair.main.path,
            ));
        }
    }
    if !run_git(&pair.root, &["status", "--porcelain"]).await?.trim().is_empty() {
        run_git(&pair.root, &["add", "-A"]).await?;
        run_git(&pair.root, &["commit", "-m", message]).await?;
    }
    let head = run_git(&pair.root, &["rev-parse", "HEAD"]).await?;
    match run_git(main, &["merge", "--no-ff", "-m", message, head.trim()]).await {
        Ok(_) => Ok(WorktreeMergeResult { merged: true, conflicts: Vec::new() }),
        Err(err) => {
            // git refuses before it starts when open changes are in the way: nothing to undo then
            if !merging(main.to_path_buf()).await {
                return Err(if err.is_empty() { "git could not merge".to_string() } else { err });
            }
            let out = run_git(main, &["diff", "--name-only", "--diff-filter=U", "-z"]).await;
            run_git(main, &["merge", "--abort"]).await?;
            let conflicts: Vec<String> = out?
                .split('\0')
                .filter(|p| !p.is_empty())
                .map(String::from)
                .collect();
            if conflicts.is_empty() {
                return Err(if err.is_empty() { "git could not merge".to_string() } else { err });
            }
            Ok(WorktreeMergeResult { merged: false, conflicts })
        }
    }
}

/// Deletes a worktree and its branch. Without `force`, git keeps anything not merged yet.
pub async fn worktree_remove(cwd: &str, force: bool) -> Result<(), String> {
    let pair = worktree_pair(cwd).await?.ok_or("This folder is not a worktree")?;
    let main = Path::new(&pair.main.path);
    if !force {
        let head = run_git(&pair.root, &["rev-parse", "HEAD"]).await?;
        if run_git(main, &["merge-base", "--is-ancestor", head.trim(), "HEAD"]).await.is_err() {
            return Err("This worktree has commits that are not merged yet".to_string());
        }
    }
    if let Err(err) = git_remove_worktree(&pair.main.path, &pair.own.path, force).await {
        let left = git_list_worktrees(&pair.main.path).await?;
        if left.iter().any(|w| w.path == pair.own.path) {
            return Err(err);
        }
        // git forgets a worktree even when it could not delete the folder. Windows keeps that
        // locked while a program works in it, and for a moment after the program has ended.
        let folder = Path::new(&pair.own.path);
        for _ in 0..5 {
            if fs::remove_dir_all(folder).is_ok() || !folder.exists() {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        }
    }
    if let Some(branch) = pair.own.branch.as_deref() {
        run_git(main, &["branch", if force { "-D" } else { "-d" }, "--", branch]).await?;
    }
    Ok(())
}

pub async fn git_unstage_all(cwd: &str) -> Result<(), String> {
    // Without HEAD, which a repository with no commits does not have
    run_git(Path::new(cwd), &["reset"]).await?;
    Ok(())
}

pub async fn git_list_branches(cwd: &str) -> Result<Vec<GitBranchInfo>, String> {
    let out = run_git(
        Path::new(cwd),
        &["branch", "--format=%(HEAD)|%(refname:short)"],
    )
    .await?;
    let mut branches = Vec::new();
    for line in out.lines() {
        if let Some((head, name)) = line.split_once('|') {
            let clean = name.trim();
            if !clean.is_empty() {
                branches.push(GitBranchInfo {
                    name: clean.to_string(),
                    current: head.trim() == "*",
                });
            }
        }
    }
    Ok(branches)
}

pub async fn git_checkout_branch(
    cwd: &str,
    branch: &str,
    create_new: bool,
) -> Result<String, String> {
    let clean = branch.trim();
    if clean.is_empty() {
        return Err("Branch name cannot be empty".to_string());
    }
    if create_new {
        run_git(Path::new(cwd), &["checkout", "-b", clean]).await
    } else {
        run_git(Path::new(cwd), &["checkout", clean]).await
    }
}

pub async fn git_pull(cwd: &str) -> Result<String, String> {
    run_git(Path::new(cwd), &["pull"]).await
}

pub async fn git_push(cwd: &str) -> Result<String, String> {
    run_git(Path::new(cwd), &["push"]).await
}

pub async fn git_stash_action(cwd: &str, pop: bool) -> Result<String, String> {
    if pop {
        run_git(Path::new(cwd), &["stash", "pop"]).await
    } else {
        run_git(Path::new(cwd), &["stash", "push", "-u"]).await
    }
}

pub async fn git_recent_commits(cwd: &str, limit: usize) -> Result<Vec<GitCommitSummary>, String> {
    let lim = limit.clamp(1, 50).to_string();
    let out = run_git(
        Path::new(cwd),
        &["log", "-n", &lim, "--pretty=format:%h%x1f%s%x1f%an%x1f%ar"],
    )
    .await?;
    let mut commits = Vec::new();
    for line in out.lines() {
        let parts: Vec<&str> = line.split('\x1f').collect();
        if parts.len() >= 4 {
            commits.push(GitCommitSummary {
                sha: parts[0].to_string(),
                subject: parts[1].to_string(),
                author: parts[2].to_string(),
                relative_time: parts[3].to_string(),
            });
        }
    }
    Ok(commits)
}

pub async fn git_commit_diff(cwd: &str, sha: &str) -> Result<String, String> {
    run_git(Path::new(cwd), &["show", "--stat", "--patch", sha]).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fuzzy_score_ranks_exact_prefix_substring_and_subsequence() {
        let exact = fuzzy_score("src/app.tsx", "app.tsx", "app.tsx");
        let prefix = fuzzy_score("src/app-shell.tsx", "app-shell.tsx", "app");
        let substr = fuzzy_score("src/my-app.tsx", "my-app.tsx", "app");
        let path_match = fuzzy_score("src/auth/login.ts", "login.ts", "auth");
        let subseq = fuzzy_score("src/components/composer.tsx", "composer.tsx", "cmpsr");
        let miss = fuzzy_score("src/index.css", "index.css", "zzzz");

        assert!(exact > prefix);
        assert!(prefix > substr);
        assert!(substr > path_match);
        assert!(path_match > subseq);
        assert!(subseq > 0);
        assert_eq!(miss, -1);
    }

    #[test]
    fn extract_number_after_parses_ahead_and_behind() {
        let meta = "[ahead 4, behind 2]";
        assert_eq!(extract_number_after(meta, "ahead "), Some(4));
        assert_eq!(extract_number_after(meta, "behind "), Some(2));
        assert_eq!(extract_number_after("[ahead 1]", "behind "), None);
    }

    #[test]
    fn workspace_file_ops_enforce_sandbox_and_search() {
        let tmp = std::env::temp_dir().join(format!("sangi_ws_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let cwd = tmp.to_str().unwrap();

        write_workspace_file(cwd, "src/hello.ts", "export const hi = 1;\nexport const two = 2;\n")
            .unwrap();
        let read = read_workspace_file(cwd, "src/hello.ts").unwrap();
        assert_eq!(read.line_count, 2);
        assert!(!read.truncated);
        assert!(read.content.contains("export const hi = 1;"));

        let matches = search_workspace_files(cwd, "hello", 10).unwrap();
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].relative_path, "src/hello.ts");

        // Security: parent-dir traversal must fail on both write and read
        assert!(write_workspace_file(cwd, "../escape.txt", "nope").is_err());
        assert!(write_workspace_file(cwd, "/sangi-escape/no.txt", "nope").is_err());
        #[cfg(windows)]
        for path in ["\\sangi-escape\\no.txt", "C:sangi-escape.txt", "C:\\sangi-escape\\no.txt"] {
            assert!(write_workspace_file(cwd, path, "nope").is_err(), "{path}");
        }
        assert!(read_workspace_file(cwd, "../escape.txt").is_err());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn git_lifecycle_status_stage_commit_branch_diff_and_worktree() {
        let tmp = std::env::temp_dir().join(format!("sangi_git_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let cwd = tmp.to_str().unwrap();

        // Init repo with local identity
        run_git(&tmp, &["init", "-b", "main"]).await.unwrap();
        run_git(&tmp, &["config", "user.name", "Sangi Tester"]).await.unwrap();
        run_git(&tmp, &["config", "user.email", "sangi@test.local"]).await.unwrap();

        // Untracked file -> stage -> commit
        write_workspace_file(cwd, "README.md", "# Hello Sangi\n").unwrap();
        let st1 = get_git_status(cwd).await;
        assert!(st1.is_git_repo);
        assert_eq!(st1.branch.as_deref(), Some("main"));
        assert_eq!(st1.files.len(), 1);
        assert_eq!(st1.files[0].status, "untracked");

        git_stage_file(cwd, "README.md").await.unwrap();
        let st2 = get_git_status(cwd).await;
        assert!(st2.files[0].staged);

        git_unstage_file(cwd, "README.md").await.unwrap();
        git_stage_all(cwd).await.unwrap();
        git_unstage_all(cwd).await.unwrap();
        assert_eq!(get_git_status(cwd).await.files[0].status, "untracked");
        git_stage_all(cwd).await.unwrap();
        git_commit(cwd, "initial commit").await.unwrap();

        let commits = git_recent_commits(cwd, 5).await.unwrap();
        assert_eq!(commits.len(), 1);
        assert_eq!(commits[0].subject, "initial commit");

        let commit_patch = git_commit_diff(cwd, &commits[0].sha).await.unwrap();
        assert!(commit_patch.contains("Hello Sangi"));

        // Modify file -> check diff -> discard
        write_workspace_file(cwd, "README.md", "# Hello Sangi\nLine 2\n").unwrap();
        let diff = get_git_diff(cwd, Some("README.md".to_string())).await.unwrap();
        assert!(diff.contains("+Line 2"));

        git_discard_file(cwd, "README.md", false).await.unwrap();
        let st_clean = get_git_status(cwd).await;
        assert!(st_clean.files.is_empty());

        // Branch create & list
        git_checkout_branch(cwd, "feat/test-branch", true).await.unwrap();
        let branches = git_list_branches(cwd).await.unwrap();
        assert!(branches.iter().any(|b| b.name == "feat/test-branch" && b.current));
        git_checkout_branch(cwd, "main", false).await.unwrap();

        // Worktree create, list & remove
        let wt_dir = tmp.parent().unwrap().join(format!("sangi_wt_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&wt_dir);
        let created = git_create_worktree(
            cwd,
            "wt/parallel",
            Some(wt_dir.to_str().unwrap().to_string()),
            None,
        )
        .await
        .unwrap();
        assert!(PathBuf::from(&created).exists());
        let wts = git_list_worktrees(cwd).await.unwrap();
        assert!(wts.len() >= 2);
        git_remove_worktree(cwd, &created, true).await.unwrap();

        let _ = fs::remove_dir_all(&wt_dir);
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn search_finds_accents_however_they_are_stored() {
        let tmp = std::env::temp_dir().join(format!("sangi_search_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let cwd = tmp.to_str().unwrap();
        let resume = "re\u{301}sume\u{301}.md";
        for path in [resume, "Library/notes.txt", "code/Library/notes.txt", ".DS_Store"] {
            write_workspace_file(cwd, path, "x").unwrap();
        }
        let find = |query: &str, home: Option<&Path>, most: usize| -> Vec<String> {
            let found = search_files(cwd, query, 10, home, most).unwrap();
            found.into_iter().map(|f| f.relative_path).collect()
        };
        // The name is given back as it is on disk
        assert_eq!(find("R\u{c9}s", None, MOST_VISITED), [resume]);
        assert_eq!(find("re\u{301}s", None, MOST_VISITED), [resume]);

        // Of the home folder of a Mac, not of a project
        assert_eq!(find("notes", Some(&tmp), MOST_VISITED), ["code/Library/notes.txt"]);
        assert_eq!(find("notes", Some(&tmp.join("code")), MOST_VISITED).len(), 2);
        assert!(find("DS_Store", None, MOST_VISITED).is_empty());
        assert!(find("notes", None, 1).is_empty());
        let _ = fs::remove_dir_all(&tmp);
    }

    /// Names as macOS gives them to screenshots, in a project that is a folder of a repository.
    #[tokio::test]
    async fn git_handles_any_name_in_a_part_of_a_repository() {
        let tmp = std::env::temp_dir().join(format!("sangi_names_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let project = tmp.join("apps/my app");
        fs::create_dir_all(&project).unwrap();
        let (top, cwd) = (tmp.to_str().unwrap(), project.to_str().unwrap());

        let plain = get_git_status(cwd).await;
        assert!(!plain.is_git_repo);
        assert_eq!(plain.error, None);

        run_git(&tmp, &["init", "-b", "main"]).await.unwrap();
        run_git(&tmp, &["config", "user.name", "Sangi Tester"]).await.unwrap();
        run_git(&tmp, &["config", "user.email", "sangi@test.local"]).await.unwrap();
        run_git(&tmp, &["config", "core.autocrlf", "false"]).await.unwrap();
        // Settings of the user that change the names in a diff
        run_git(&tmp, &["config", "diff.relative", "true"]).await.unwrap();
        run_git(&tmp, &["config", "diff.noprefix", "true"]).await.unwrap();

        let shot = "apps/my app/Screenshot 10.22.33\u{202f}AM.txt";
        let names = [shot, "apps/my app/caf\u{e9} [1].txt", "outside \u{5c71}.txt"];
        let status = |want: &'static str| async move {
            let status = get_git_status(cwd).await;
            assert_eq!(status.error, None);
            let mut files: Vec<_> =
                status.files.into_iter().filter(|f| f.status == want).map(|f| f.path).collect();
            files.sort();
            files
        };

        write_workspace_file(top, "apps/my app/start.txt", "one\ntwo\nthree\n").unwrap();
        write_workspace_file(top, "apps/my app/caf\u{e9} 1.txt", "not this one\n").unwrap();
        git_stage_all(cwd).await.unwrap();
        git_commit(cwd, "start").await.unwrap();
        for name in names {
            write_workspace_file(top, name, "a\n").unwrap();
        }
        assert_eq!(status("untracked").await, names);
        for name in names {
            let diff = get_git_diff(cwd, Some(name.into())).await.unwrap();
            assert!(diff.contains(&format!("+++ b/{name}\n")) && diff.contains("+a"), "{diff}");
            git_stage_file(cwd, name).await.unwrap();
        }
        assert_eq!(status("added").await, names);
        git_unstage_file(cwd, shot).await.unwrap();
        assert_eq!(status("untracked").await, [shot]);
        git_stage_file(cwd, shot).await.unwrap();
        git_commit(cwd, "names").await.unwrap();

        // Only the named file changes, not the one its brackets would stand for
        for name in names.iter().copied().chain(["apps/my app/caf\u{e9} 1.txt"]) {
            write_workspace_file(top, name, "a\nb\n").unwrap();
        }
        let changed = get_git_status(cwd).await.files;
        assert!(changed.iter().all(|f| f.status == "modified" && f.additions > 0), "{changed:?}");
        let diff = get_git_diff(cwd, Some(shot.into())).await.unwrap();
        assert!(diff.contains(&format!("+++ b/{shot}")) && diff.contains("+b"), "{diff}");
        for name in names {
            git_discard_file(cwd, name, false).await.unwrap();
        }
        assert_eq!(status("modified").await, ["apps/my app/caf\u{e9} 1.txt"]);
        git_discard_file(cwd, "apps/my app/caf\u{e9} 1.txt", false).await.unwrap();

        // A renamed file has one name, and no longer takes the next file along
        let renamed = if cfg!(windows) { "apps/my app/\u{e9}nd.txt" } else { "apps/my app/a -> \u{e9}.txt" };
        run_git(&tmp, &["mv", "apps/my app/start.txt", renamed]).await.unwrap();
        write_workspace_file(top, renamed, "one\ntwo\nthree\nfour\n").unwrap();
        write_workspace_file(top, names[2], "z\n").unwrap();
        let files = get_git_status(cwd).await.files;
        let seen: Vec<_> =
            files.iter().map(|f| (f.path.as_str(), f.status.as_str(), f.additions)).collect();
        assert_eq!(seen, [(renamed, "renamed", 1), (names[2], "modified", 1)]);
        git_unstage_file(cwd, renamed).await.unwrap();
        assert!(get_git_status(cwd).await.files.iter().all(|f| !f.staged));
        git_discard_file(cwd, renamed, true).await.unwrap();
        git_discard_file(cwd, "apps/my app/start.txt", false).await.unwrap();
        git_discard_file(cwd, names[2], false).await.unwrap();
        assert!(get_git_status(cwd).await.files.is_empty());

        // A new folder is one entry, and goes with what is in it
        write_workspace_file(top, "apps/new \u{e9}/deep/a.txt", "x\n").unwrap();
        write_workspace_file(top, "apps/new \u{e9}/b.txt", "y\n").unwrap();
        assert_eq!(status("untracked").await, ["apps/new \u{e9}/"]);
        let diff = get_git_diff(cwd, Some("apps/new \u{e9}/".into())).await.unwrap();
        assert!(diff.contains("+x") && diff.contains("+y"), "{diff}");
        git_discard_file(cwd, "apps/new \u{e9}/", true).await.unwrap();
        assert!(!tmp.join("apps/new \u{e9}").exists());

        // What was not deleted is said, and a repository of its own is never deleted
        assert!(git_discard_file(cwd, "apps/gone.txt", true).await.is_err());
        run_git(&tmp, &["init", "inner"]).await.unwrap();
        write_workspace_file(top, "inner/a.txt", "x\n").unwrap();
        assert!(git_discard_file(cwd, "inner/", true).await.is_err());
        assert!(tmp.join("inner/a.txt").exists());
        let _ = fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn a_git_that_fails_says_why() {
        let tmp = std::env::temp_dir().join(format!("sangi_broken_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        run_git(&tmp, &["init"]).await.unwrap();
        fs::write(tmp.join(".git/config"), "[core\n").unwrap();
        let status = get_git_status(tmp.to_str().unwrap()).await;
        assert!(!status.is_git_repo);
        assert!(status.error.unwrap().contains("config"));
        let _ = fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn worktree_review_merge_conflict_and_removal() {
        let tmp = std::env::temp_dir().join(format!("sangi_review_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let main = tmp.join("repo");
        fs::create_dir_all(&main).unwrap();
        let cwd = main.to_str().unwrap();
        run_git(&main, &["init", "-b", "main"]).await.unwrap();
        run_git(&main, &["config", "user.name", "Sangi Tester"]).await.unwrap();
        run_git(&main, &["config", "user.email", "sangi@test.local"]).await.unwrap();
        run_git(&main, &["config", "core.autocrlf", "false"]).await.unwrap();
        write_workspace_file(cwd, "a.txt", "one\n").unwrap();
        git_stage_all(cwd).await.unwrap();
        git_commit(cwd, "start").await.unwrap();
        assert!(worktree_review(cwd).await.unwrap().is_none(), "the main checkout is no worktree");
        assert!(worktree_merge(cwd, "x").await.is_err());
        assert!(worktree_remove(cwd, true).await.is_err());

        let first = git_create_worktree(cwd, "try/first", None, None).await.unwrap();
        let second = git_create_worktree(cwd, "try/second", None, None).await.unwrap();

        // Committed, uncommitted and new files all count
        write_workspace_file(&first, "b.txt", "b\n").unwrap();
        git_stage_all(&first).await.unwrap();
        git_commit(&first, "add b").await.unwrap();
        write_workspace_file(&first, "a.txt", "one\ntwo\n").unwrap();
        write_workspace_file(&first, "new file.txt", "x\ny\n").unwrap();
        let review = worktree_review(&first).await.unwrap().unwrap();
        assert_eq!(review.branch.as_deref(), Some("try/first"));
        assert_eq!(review.main_branch.as_deref(), Some("main"));
        let mut stats: Vec<_> = review.files.iter().map(|f| (f.path.as_str(), f.additions)).collect();
        stats.sort();
        assert_eq!(stats, [("a.txt", 1), ("b.txt", 1), ("new file.txt", 2)]);
        let diff = worktree_diff(&first).await.unwrap();
        assert!(diff.contains("+two") && diff.contains("+++ b/new file.txt") && diff.contains("+b"));

        // Unmerged work is only removed when forced
        assert!(worktree_remove(&first, false).await.is_err());
        assert!(Path::new(&first).exists());

        // Later commits in the main checkout are not the worktree's changes
        write_workspace_file(cwd, "main.txt", "m\n").unwrap();
        git_stage_all(cwd).await.unwrap();
        git_commit(cwd, "main moves on").await.unwrap();
        assert_eq!(worktree_review(&first).await.unwrap().unwrap().files.len(), 3);

        // Open changes in the way: refused, and kept
        write_workspace_file(cwd, "a.txt", "mine\n").unwrap();
        assert!(worktree_merge(&first, "First").await.is_err());
        assert_eq!(fs::read_to_string(main.join("a.txt")).unwrap(), "mine\n");
        git_discard_file(cwd, "a.txt", false).await.unwrap();

        assert!(worktree_merge(&first, "First").await.unwrap().merged);
        assert_eq!(fs::read_to_string(main.join("a.txt")).unwrap(), "one\ntwo\n");

        // Both changed the same line: reported, and the main checkout is as it was
        write_workspace_file(&second, "a.txt", "one\nother\n").unwrap();
        let clash = worktree_merge(&second, "Second").await.unwrap();
        assert!(!clash.merged);
        assert_eq!(clash.conflicts, ["a.txt"]);
        assert!(get_git_status(cwd).await.files.is_empty());
        assert_eq!(fs::read_to_string(main.join("a.txt")).unwrap(), "one\ntwo\n");

        worktree_remove(&first, false).await.unwrap();
        worktree_remove(&second, true).await.unwrap();
        assert!(!Path::new(&first).exists() && !Path::new(&second).exists());
        let branches = git_list_branches(cwd).await.unwrap();
        assert_eq!(branches.len(), 1);

        // Started from another branch: that branch's commits are not the session's work
        git_checkout_branch(cwd, "develop", true).await.unwrap();
        write_workspace_file(cwd, "develop.txt", "d\n").unwrap();
        git_stage_all(cwd).await.unwrap();
        git_commit(cwd, "develop").await.unwrap();
        git_checkout_branch(cwd, "main", false).await.unwrap();
        let third = git_create_worktree(cwd, "try/third", None, Some("develop".into())).await.unwrap();
        write_workspace_file(&third, "c.txt", "c\n").unwrap();
        let files = worktree_review(&third).await.unwrap().unwrap().files;
        assert_eq!(files.iter().map(|f| f.path.as_str()).collect::<Vec<_>>(), ["c.txt"]);
        assert!(worktree_merge(&third, "Third").await.unwrap_err().contains("started from develop"));
        git_checkout_branch(cwd, "develop", false).await.unwrap();
        // The branch itself may have been rewritten since
        run_git(&main, &["commit", "--amend", "-m", "develop, again"]).await.unwrap();
        assert!(worktree_merge(&third, "Third").await.unwrap().merged);

        // A program that works in the folder keeps Windows from deleting it, but not from finishing
        #[cfg(windows)]
        {
            let mut busy = std::process::Command::new("cmd")
                .args(["/c", "ping -n 30 127.0.0.1 >nul"])
                .current_dir(&third)
                .spawn()
                .unwrap();
            worktree_remove(&third, true).await.unwrap();
            assert_eq!(git_list_branches(cwd).await.unwrap().len(), 2);
            assert!(fs::read_dir(&third).map_or(true, |mut d| d.next().is_none()));
            let _ = std::process::Command::new("taskkill")
                .args(["/t", "/f", "/pid", &busy.id().to_string()])
                .output();
            let _ = busy.wait();
        }
        let _ = fs::remove_dir_all(&tmp);
    }
}
