use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedSessionSummary {
    pub id: String,
    pub path: String,
    pub title: String,
    pub cwd: Option<String>,
    pub updated_at: i64,
    pub message_count: usize,
    pub model: Option<String>,
}

fn omp_sessions_root() -> Option<PathBuf> {
    if let Ok(custom) = std::env::var("PI_CODING_AGENT_DIR") {
        let p = PathBuf::from(custom).join("sessions");
        if p.exists() {
            return Some(p);
        }
    }
    let home = dirs::home_dir()?;
    let primary = home.join(".omp").join("agent").join("sessions");
    if primary.exists() {
        return Some(primary);
    }
    let fallback = home.join(".pi").join("agent").join("sessions");
    if fallback.exists() {
        return Some(fallback);
    }
    Some(primary)
}

fn summarize_session_file(path: &Path) -> Option<SavedSessionSummary> {
    let meta = fs::metadata(path).ok()?;
    let updated_at = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);

    let file = fs::File::open(path).ok()?;
    let reader = BufReader::new(file);

    let mut id = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let mut cwd: Option<String> = None;
    let mut title: Option<String> = None;
    let mut first_user_text: Option<String> = None;
    let mut model: Option<String> = None;
    let mut message_count: usize = 0;

    for line in reader.lines().take(250).flatten() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };

        let entry_type = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
        if entry_type == "session" || entry_type == "session_init" {
            if let Some(sid) = val.get("id").and_then(|v| v.as_str()) {
                id = sid.to_string();
            }
            if let Some(dir) = val.get("cwd").and_then(|v| v.as_str()) {
                cwd = Some(dir.to_string());
            }
            if let Some(t) = val.get("title").and_then(|v| v.as_str()) {
                if !t.trim().is_empty() {
                    title = Some(t.trim().to_string());
                }
            }
        } else if entry_type == "session_info" || entry_type == "rename" {
            if let Some(t) = val
                .get("name")
                .or_else(|| val.get("title"))
                .and_then(|v| v.as_str())
            {
                if !t.trim().is_empty() {
                    title = Some(t.trim().to_string());
                }
            }
        } else if entry_type == "model_change" {
            if let Some(m) = val
                .get("modelId")
                .or_else(|| val.get("model"))
                .and_then(|v| v.as_str())
            {
                model = Some(m.to_string());
            }
        } else if entry_type == "message" {
            message_count += 1;
            if let Some(msg) = val.get("message") {
                let role = msg.get("role").and_then(|v| v.as_str()).unwrap_or("");
                if role == "user" && first_user_text.is_none() {
                    first_user_text = extract_text_from_content(msg.get("content"));
                }
                if role == "assistant" {
                    if let Some(m) = msg.get("model").and_then(|v| v.as_str()) {
                        model = Some(m.to_string());
                    }
                }
            }
        }
    }

    let final_title = title
        .or(first_user_text)
        .unwrap_or_else(|| "Untitled session".to_string());
    let truncated_title = if final_title.chars().count() > 72 {
        let s: String = final_title.chars().take(72).collect();
        format!("{}…", s.trim_end())
    } else {
        final_title
    };

    Some(SavedSessionSummary {
        id,
        path: path.to_string_lossy().to_string(),
        title: truncated_title,
        cwd,
        updated_at,
        message_count,
        model,
    })
}

fn extract_text_from_content(content: Option<&Value>) -> Option<String> {
    let val = content?;
    if let Some(s) = val.as_str() {
        let trimmed = s.trim();
        if !trimmed.is_empty() {
            return Some(trimmed.lines().next().unwrap_or(trimmed).to_string());
        }
    }
    if let Some(arr) = val.as_array() {
        for block in arr {
            if block.get("type").and_then(|v| v.as_str()) == Some("text") {
                if let Some(text) = block.get("text").and_then(|v| v.as_str()) {
                    let trimmed = text.trim();
                    if !trimmed.is_empty() {
                        return Some(trimmed.lines().next().unwrap_or(trimmed).to_string());
                    }
                }
            }
        }
    }
    None
}

pub fn list_saved_sessions(cwd_filter: Option<String>, limit: usize) -> Vec<SavedSessionSummary> {
    let Some(root) = omp_sessions_root() else {
        return Vec::new();
    };
    if !root.exists() {
        return Vec::new();
    }

    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir(&root) else {
        return out;
    };

    let normalized_filter = cwd_filter
        .as_deref()
        .map(|s| s.trim_end_matches(['/', '\\']).to_lowercase());

    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let Ok(files) = fs::read_dir(&path) {
                for f in files.flatten() {
                    let fp = f.path();
                    if fp.extension().and_then(|e| e.to_str()) == Some("jsonl") {
                        if let Some(summary) = summarize_session_file(&fp) {
                            if let Some(ref filter) = normalized_filter {
                                let matches = summary
                                    .cwd
                                    .as_deref()
                                    .map(|c| c.trim_end_matches(['/', '\\']).to_lowercase() == *filter)
                                    .unwrap_or(false);
                                if !matches {
                                    continue;
                                }
                            }
                            out.push(summary);
                        }
                    }
                }
            }
        } else if path.extension().and_then(|e| e.to_str()) == Some("jsonl") {
            if let Some(summary) = summarize_session_file(&path) {
                out.push(summary);
            }
        }
    }

    out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    out.truncate(limit);
    out
}

pub fn delete_saved_session(path_str: &str) -> Result<(), String> {
    let root = omp_sessions_root()
        .ok_or_else(|| "Could not determine omp sessions directory".to_string())?
        .canonicalize()
        .map_err(|e| format!("Sessions directory not accessible: {}", e))?;

    let target = PathBuf::from(path_str)
        .canonicalize()
        .map_err(|e| format!("Session file not found: {}", e))?;

    if !target.starts_with(&root) {
        return Err("Refusing to delete file outside omp sessions directory".to_string());
    }
    if target.extension().and_then(|e| e.to_str()) != Some("jsonl") {
        return Err("Refusing to delete non-JSONL session file".to_string());
    }

    fs::remove_file(&target).map_err(|e| format!("Failed deleting session: {}", e))?;
    Ok(())
}

pub fn export_text_file(target_path: &str, content: &str) -> Result<(), String> {
    let path = PathBuf::from(target_path);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating parent dirs: {}", e))?;
    }
    fs::write(&path, content).map_err(|e| format!("Failed writing export file: {}", e))?;
    Ok(())
}
