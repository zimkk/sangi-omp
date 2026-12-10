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
    pub additions: usize,
    pub deletions: usize,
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

        let (status, staged) = if x == '?' && y == '?' {
            ("untracked".to_string(), false)
        } else if x == 'A' || y == 'A' {
            ("added".to_string(), x == 'A')
        } else if x == 'D' || y == 'D' {
            ("deleted".to_string(), x == 'D')
        } else if x == 'R' || y == 'R' {
            ("renamed".to_string(), x == 'R')
        } else {
            ("modified".to_string(), x != ' ')
        };

        files.push(GitFileChange {
            path,
            status,
            staged,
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
