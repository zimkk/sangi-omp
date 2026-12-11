use crate::omp::augmented_path;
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
}

pub fn search_workspace_files(
    cwd: &str,
    query: &str,
    limit: usize,
) -> Result<Vec<WorkspaceFileEntry>, String> {
    let root = PathBuf::from(cwd);
    if !root.exists() {
        return Err(format!("Workspace directory does not exist: {}", cwd));
    }

    let q = query.trim().to_lowercase();
    let mut results: Vec<(i32, WorkspaceFileEntry)> = Vec::new();

    let walker = WalkBuilder::new(&root)
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .max_depth(Some(8))
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy();
            name != ".git"
                && name != "node_modules"
                && name != "target"
                && name != ".next"
                && name != "dist"
                && name != ".turbo"
        })
        .build();

    for entry in walker.flatten() {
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
            fuzzy_score(&rel_str.to_lowercase(), &name.to_lowercase(), &q)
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

async fn run_git(cwd: &Path, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.args(args)
        .current_dir(cwd)
        .env("PATH", augmented_path());
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd
        .output()
        .await
        .map_err(|e| format!("Failed to invoke git: {}", e))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(stderr);
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

pub async fn get_git_status(cwd: &str) -> GitStatusResult {
    let root = PathBuf::from(cwd);
    if !root.exists() {
        return GitStatusResult {
            is_git_repo: false,
            branch: None,
            ahead: 0,
            behind: 0,
            files: Vec::new(),
        };
    }

    let Ok(porcelain) = run_git(&root, &["status", "--porcelain=v1", "-b"]).await else {
        return GitStatusResult {
            is_git_repo: false,
            branch: None,
            ahead: 0,
            behind: 0,
            files: Vec::new(),
        };
    };

    let mut branch: Option<String> = None;
    let mut ahead = 0usize;
    let mut behind = 0usize;
    let mut files = Vec::new();

    for line in porcelain.lines() {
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
        let raw_path = line[3..].trim();
        let path = raw_path
            .split(" -> ")
            .last()
            .unwrap_or(raw_path)
            .trim_matches('"')
            .to_string();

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
    if let Ok(numstat) = run_git(&root, &["diff", "HEAD", "--numstat"]).await {
        for line in numstat.lines() {
            let parts: Vec<&str> = line.split('\t').collect();
            if parts.len() >= 3 {
                let add = parts[0].parse::<usize>().unwrap_or(0);
                let del = parts[1].parse::<usize>().unwrap_or(0);
                let fp = parts[2];
                if let Some(entry) = files.iter_mut().find(|f| f.path == fp) {
                    entry.additions = add;
                    entry.deletions = del;
                }
            }
        }
    }

    GitStatusResult {
        is_git_repo: true,
        branch,
        ahead,
        behind,
        files,
    }
}

fn extract_number_after(haystack: &str, needle: &str) -> Option<usize> {
    let idx = haystack.find(needle)?;
    let tail = &haystack[idx + needle.len()..];
    let digits: String = tail.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

pub async fn get_git_diff(cwd: &str, file_path: Option<String>) -> Result<String, String> {
    let root = PathBuf::from(cwd);
    if !root.exists() {
        return Err("Workspace does not exist".to_string());
    }

    if let Some(fp) = file_path.as_deref().filter(|s| !s.trim().is_empty()) {
        // Try diff against HEAD first
        if let Ok(diff) = run_git(&root, &["diff", "HEAD", "--", fp]).await {
            if !diff.trim().is_empty() {
                return Ok(diff);
            }
        }
        // Fallback: unstaged diff
        if let Ok(diff) = run_git(&root, &["diff", "--", fp]).await {
            if !diff.trim().is_empty() {
                return Ok(diff);
            }
        }
        // Fallback: untracked new file — synthesize unified diff
        let full = root.join(fp);
        if full.is_file() {
            if let Ok(content) = fs::read_to_string(&full) {
                let lines: Vec<&str> = content.lines().collect();
                let mut synthetic = format!(
                    "diff --git a/{fp} b/{fp}\nnew file mode 100644\n--- /dev/null\n+++ b/{fp}\n@@ -0,0 +1,{} @@\n",
                    lines.len()
                );
                for l in lines {
                    synthetic.push('+');
                    synthetic.push_str(l);
                    synthetic.push('\n');
                }
                return Ok(synthetic);
            }
        }
        return Ok(String::new());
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
    if rel.is_absolute()
        || rel
            .components()
            .any(|c| matches!(c, std::path::Component::ParentDir))
    {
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
    run_git(Path::new(cwd), &["add", "--", file_path]).await?;
    Ok(())
}

pub async fn git_unstage_file(cwd: &str, file_path: &str) -> Result<(), String> {
    if run_git(Path::new(cwd), &["reset", "HEAD", "--", file_path])
        .await
        .is_err()
    {
        run_git(Path::new(cwd), &["rm", "--cached", "--", file_path]).await?;
    }
    Ok(())
}

pub async fn git_stage_all(cwd: &str) -> Result<(), String> {
    run_git(Path::new(cwd), &["add", "-A"]).await?;
    Ok(())
}

pub async fn git_discard_file(cwd: &str, file_path: &str, untracked: bool) -> Result<(), String> {
    let root = PathBuf::from(cwd);
    if untracked {
        let target = root.join(file_path);
        if target.is_file() {
            fs::remove_file(&target).map_err(|e| format!("Failed removing untracked file: {}", e))?;
        }
        return Ok(());
    }
    run_git(&root, &["checkout", "--", file_path]).await?;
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
    if run_git(&root, &["worktree", "add", "-b", &safe_branch, &target_str])
        .await
        .is_err()
    {
        run_git(&root, &["worktree", "add", &target_str, &safe_branch]).await?;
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

pub async fn git_unstage_all(cwd: &str) -> Result<(), String> {
    run_git(Path::new(cwd), &["reset", "HEAD"]).await?;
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
}
