use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerEntry {
    pub name: String,
    pub scope: String, // "project" | "user" | "claude"
    pub transport: String, // "stdio" | "http"
    pub command: Option<String>,
    pub args: Vec<String>,
    pub url: Option<String>,
    pub env_keys: Vec<String>,
    pub enabled: bool,
    pub source_file: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerUpsert {
    pub name: String,
    pub scope: String, // "project" | "user"
    pub transport: String,
    pub command: Option<String>,
    pub args: Vec<String>,
    pub url: Option<String>,
    pub env: HashMap<String, String>,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillInfo {
    pub name: String,
    pub description: String,
    pub scope: String, // "project" | "user" | "claude" | "antigravity"
    pub path: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstructionDoc {
    pub name: String,
    pub relative_path: String,
    pub exists: bool,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ArtifactDoc {
    pub title: String,
    pub relative_path: String,
    pub kind: String, // "plan" | "todo" | "rules" | "artifact"
    pub updated_at: i64,
    pub content: String,
}

pub fn omp_agent_dir() -> Option<PathBuf> {
    if let Ok(custom) = std::env::var("PI_CODING_AGENT_DIR") {
        return Some(PathBuf::from(custom));
    }
    Some(dirs::home_dir()?.join(".omp").join("agent"))
}

fn read_mcp_file(path: &Path, scope: &str) -> Vec<McpServerEntry> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    let Some(servers) = val
        .get("mcpServers")
        .or_else(|| val.get("servers"))
        .and_then(|v| v.as_object())
    else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for (name, cfg) in servers {
        let Some(obj) = cfg.as_object() else {
            continue;
        };
        let url = obj
            .get("url")
            .or_else(|| obj.get("serverUrl"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let command = obj
            .get("command")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let args = obj
            .get("args")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        let env_keys = obj
            .get("env")
            .and_then(|v| v.as_object())
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default();
        let disabled = obj
            .get("disabled")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let transport = if url.is_some() {
            "http".to_string()
        } else {
            "stdio".to_string()
        };

        out.push(McpServerEntry {
            name: name.clone(),
            scope: scope.to_string(),
            transport,
            command,
            args,
            url,
            env_keys,
            enabled: !disabled,
            source_file: path.to_string_lossy().to_string(),
        });
    }
    out
}

pub fn list_mcp_servers(cwd: &str) -> Vec<McpServerEntry> {
    let mut list = Vec::new();
    let root = PathBuf::from(cwd);

    // Project configs
    for rel in [".omp/mcp.json", ".mcp.json"] {
        let p = root.join(rel);
        if p.is_file() {
            list.extend(read_mcp_file(&p, "project"));
        }
    }

    // User omp config
    if let Some(agent_dir) = omp_agent_dir() {
        let p = agent_dir.join("mcp.json");
        if p.is_file() {
            list.extend(read_mcp_file(&p, "user"));
        }
    }

    // Claude config (for discovery / one-click import)
    if let Some(home) = dirs::home_dir() {
        let claude_json = home.join(".claude.json");
        if claude_json.is_file() {
            list.extend(read_mcp_file(&claude_json, "claude"));
        }
    }

    list
}

fn target_mcp_path(cwd: &str, scope: &str) -> Result<PathBuf, String> {
    if scope == "user" {
        let dir = omp_agent_dir().ok_or_else(|| "Cannot locate ~/.omp/agent".to_string())?;
        Ok(dir.join("mcp.json"))
    } else {
        Ok(PathBuf::from(cwd).join(".omp").join("mcp.json"))
    }
}

pub fn save_mcp_server(cwd: &str, input: McpServerUpsert) -> Result<(), String> {
    let name = input.name.trim();
    if name.is_empty() {
        return Err("MCP server name cannot be empty".to_string());
    }
    let path = target_mcp_path(cwd, &input.scope)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating config dir: {}", e))?;
    }

    let mut root_val = if path.is_file() {
        fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str::<Value>(&s).ok())
            .unwrap_or_else(|| Value::Object(Map::new()))
    } else {
        Value::Object(Map::new())
    };

    let root_obj = root_val
        .as_object_mut()
        .ok_or_else(|| "Invalid JSON in mcp.json".to_string())?;

    if !root_obj.contains_key("mcpServers") {
        root_obj.insert("mcpServers".to_string(), Value::Object(Map::new()));
    }

    let servers = root_obj
        .get_mut("mcpServers")
        .and_then(|v| v.as_object_mut())
        .ok_or_else(|| "Invalid mcpServers section".to_string())?;

    let mut entry = Map::new();
    if input.transport == "http" {
        if let Some(url) = input.url.filter(|u| !u.trim().is_empty()) {
            entry.insert("url".to_string(), Value::String(url.trim().to_string()));
        } else {
            return Err("URL is required for HTTP/SSE MCP servers".to_string());
        }
    } else {
        let cmd = input
            .command
            .filter(|c| !c.trim().is_empty())
            .ok_or_else(|| "Command is required for stdio MCP servers".to_string())?;
        entry.insert("command".to_string(), Value::String(cmd.trim().to_string()));
        entry.insert(
            "args".to_string(),
            Value::Array(input.args.into_iter().map(Value::String).collect()),
        );
    }

    if !input.env.is_empty() {
        let mut env_map = Map::new();
        for (k, v) in input.env {
            if !k.trim().is_empty() {
                env_map.insert(k.trim().to_string(), Value::String(v));
            }
        }
        if !env_map.is_empty() {
            entry.insert("env".to_string(), Value::Object(env_map));
        }
    }

    if !input.enabled {
        entry.insert("disabled".to_string(), Value::Bool(true));
    }

    servers.insert(name.to_string(), Value::Object(entry));
    let pretty = serde_json::to_string_pretty(&root_val)
        .map_err(|e| format!("Failed serializing mcp.json: {}", e))?;
    fs::write(&path, pretty).map_err(|e| format!("Failed writing mcp.json: {}", e))?;
    Ok(())
}

pub fn delete_mcp_server(cwd: &str, scope: &str, name: &str) -> Result<(), String> {
    let path = target_mcp_path(cwd, scope)?;
    if !path.is_file() {
        return Ok(());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("Failed reading mcp.json: {}", e))?;
    let mut val: Value =
        serde_json::from_str(&raw).map_err(|e| format!("Invalid JSON in mcp.json: {}", e))?;
    if let Some(servers) = val.get_mut("mcpServers").and_then(|v| v.as_object_mut()) {
        servers.remove(name);
    }
    let pretty = serde_json::to_string_pretty(&val)
        .map_err(|e| format!("Failed serializing mcp.json: {}", e))?;
    fs::write(&path, pretty).map_err(|e| format!("Failed writing mcp.json: {}", e))?;
    Ok(())
}

fn scan_skills_dir(dir: &Path, scope: &str) -> Vec<SkillInfo> {
    let mut out = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return out;
    };

    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let skill_md = p.join("SKILL.md");
        if !skill_md.is_file() {
            continue;
        }
        let Ok(content) = fs::read_to_string(&skill_md) else {
            continue;
        };
        let folder_name = p
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "skill".to_string());
        let (fm_name, fm_desc) = parse_frontmatter(&content);
        out.push(SkillInfo {
            name: fm_name.unwrap_or(folder_name),
            description: fm_desc.unwrap_or_else(|| "Custom skill".to_string()),
            scope: scope.to_string(),
            path: skill_md.to_string_lossy().to_string(),
            content,
        });
    }
    out
}

fn parse_frontmatter(md: &str) -> (Option<String>, Option<String>) {
    let trimmed = md.trim_start();
    if !trimmed.starts_with("---") {
        return (None, None);
    }
    let rest = &trimmed[3..];
    let Some(end) = rest.find("\n---") else {
        return (None, None);
    };
    let fm = &rest[..end];
    let mut name = None;
    let mut desc = None;
    for line in fm.lines() {
        if let Some(v) = line.strip_prefix("name:") {
            let clean = v.trim().trim_matches(['"', '\'']);
            if !clean.is_empty() {
                name = Some(clean.to_string());
            }
        } else if let Some(v) = line.strip_prefix("description:") {
            let clean = v.trim().trim_matches(['"', '\'']);
            if !clean.is_empty() {
                desc = Some(clean.to_string());
            }
        }
    }
    (name, desc)
}

pub fn list_skills(cwd: &str) -> Vec<SkillInfo> {
    let mut all = Vec::new();
    let root = PathBuf::from(cwd);

    all.extend(scan_skills_dir(&root.join(".omp").join("skills"), "project"));
    all.extend(scan_skills_dir(&root.join(".claude").join("skills"), "claude"));

    if let Some(agent_dir) = omp_agent_dir() {
        all.extend(scan_skills_dir(&agent_dir.join("skills"), "user"));
    }
    if let Some(home) = dirs::home_dir() {
        all.extend(scan_skills_dir(&home.join(".claude").join("skills"), "claude"));
        all.extend(scan_skills_dir(
            &home.join(".gemini").join("antigravity").join("skills"),
            "antigravity",
        ));
    }

    all.sort_by(|a, b| a.name.cmp(&b.name));
    all
}

pub fn create_skill(
    cwd: &str,
    scope: &str,
    name: &str,
    description: &str,
    body: &str,
) -> Result<String, String> {
    let slug: String = name
        .trim()
        .to_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    if slug.is_empty() {
        return Err("Skill name cannot be empty".to_string());
    }

    let base_dir = if scope == "user" {
        omp_agent_dir()
            .ok_or_else(|| "Cannot locate ~/.omp/agent".to_string())?
            .join("skills")
    } else {
        PathBuf::from(cwd).join(".omp").join("skills")
    };

    let skill_dir = base_dir.join(&slug);
    fs::create_dir_all(&skill_dir).map_err(|e| format!("Failed creating skill dir: {}", e))?;
    let skill_md = skill_dir.join("SKILL.md");

    let content = format!(
        "---\nname: {}\ndescription: {}\n---\n\n{}\n",
        slug,
        description.trim(),
        body.trim()
    );
    fs::write(&skill_md, content).map_err(|e| format!("Failed writing SKILL.md: {}", e))?;
    Ok(skill_md.to_string_lossy().to_string())
}

pub fn list_instruction_docs(cwd: &str) -> Vec<InstructionDoc> {
    let root = PathBuf::from(cwd);
    let candidates = [
        ("AGENTS.md", "AGENTS.md"),
        ("CLAUDE.md", "CLAUDE.md"),
        (".omp/instructions.md", ".omp/instructions.md"),
    ];
    candidates
        .into_iter()
        .map(|(name, rel)| {
            let p = root.join(rel);
            let exists = p.is_file();
            let content = if exists {
                fs::read_to_string(&p).unwrap_or_default()
            } else {
                String::new()
            };
            InstructionDoc {
                name: name.to_string(),
                relative_path: rel.to_string(),
                exists,
                content,
            }
        })
        .collect()
}

pub fn list_workspace_artifacts(cwd: &str) -> Vec<ArtifactDoc> {
    let root = PathBuf::from(cwd);
    let mut docs = Vec::new();

    let known = [
        ("Implementation Plan", "PLAN.md", "plan"),
        ("Implementation Plan", "IMPLEMENTATION_PLAN.md", "plan"),
        ("Task Checklist", "TODO.md", "todo"),
        ("Walkthrough", "WALKTHROUGH.md", "artifact"),
        ("Agent Rules", "AGENTS.md", "rules"),
        ("Claude Rules", "CLAUDE.md", "rules"),
    ];

    for (title, rel, kind) in known {
        let p = root.join(rel);
        if p.is_file() {
            if let Ok(content) = fs::read_to_string(&p) {
                let updated_at = fs::metadata(&p)
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                docs.push(ArtifactDoc {
                    title: title.to_string(),
                    relative_path: rel.to_string(),
                    kind: kind.to_string(),
                    updated_at,
                    content,
                });
            }
        }
    }

    // Also inspect .omp/artifacts/*.md if present
    let art_dir = root.join(".omp").join("artifacts");
    if let Ok(entries) = fs::read_dir(&art_dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.extension().and_then(|e| e.to_str()) == Some("md") {
                if let Ok(content) = fs::read_to_string(&p) {
                    let fname = p
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_else(|| "artifact.md".to_string());
                    let updated_at = fs::metadata(&p)
                        .ok()
                        .and_then(|m| m.modified().ok())
                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|d| d.as_millis() as i64)
                        .unwrap_or(0);
                    docs.push(ArtifactDoc {
                        title: fname.trim_end_matches(".md").to_string(),
                        relative_path: format!(".omp/artifacts/{}", fname),
                        kind: "artifact".to_string(),
                        updated_at,
                        content,
                    });
                }
            }
        }
    }

    docs.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    docs
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcp_server_crud_stdio_http_and_delete() {
        let tmp = std::env::temp_dir().join(format!("sangi_mcp_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let cwd = tmp.to_str().unwrap();

        let mut env = HashMap::new();
        env.insert("DEMO_TOKEN".to_string(), "xyz".to_string());

        save_mcp_server(
            cwd,
            McpServerUpsert {
                name: "fs-server".to_string(),
                scope: "project".to_string(),
                transport: "stdio".to_string(),
                command: Some("npx".to_string()),
                args: vec!["-y".to_string(), "demo-mcp".to_string()],
                url: None,
                env,
                enabled: true,
            },
        )
        .unwrap();

        save_mcp_server(
            cwd,
            McpServerUpsert {
                name: "remote-sse".to_string(),
                scope: "project".to_string(),
                transport: "http".to_string(),
                command: None,
                args: vec![],
                url: Some("https://mcp.example.com/sse".to_string()),
                env: HashMap::new(),
                enabled: false,
            },
        )
        .unwrap();

        let project_only: Vec<_> = list_mcp_servers(cwd)
            .into_iter()
            .filter(|s| s.scope == "project")
            .collect();
        assert_eq!(project_only.len(), 2);

        let fs_srv = project_only.iter().find(|s| s.name == "fs-server").unwrap();
        assert_eq!(fs_srv.transport, "stdio");
        assert_eq!(fs_srv.command.as_deref(), Some("npx"));
        assert!(fs_srv.enabled);
        assert!(fs_srv.env_keys.contains(&"DEMO_TOKEN".to_string()));

        let http_srv = project_only.iter().find(|s| s.name == "remote-sse").unwrap();
        assert_eq!(http_srv.transport, "http");
        assert!(!http_srv.enabled);

        delete_mcp_server(cwd, "project", "fs-server").unwrap();
        let after: Vec<_> = list_mcp_servers(cwd)
            .into_iter()
            .filter(|s| s.scope == "project")
            .collect();
        assert_eq!(after.len(), 1);
        assert_eq!(after[0].name, "remote-sse");

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn skills_frontmatter_instructions_and_artifacts_discovery() {
        let tmp = std::env::temp_dir().join(format!("sangi_skill_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let cwd = tmp.to_str().unwrap();

        let created_path = create_skill(
            cwd,
            "project",
            "Code Review Pro",
            "Strict diff review rules",
            "# Steps\n1. Check types",
        )
        .unwrap();
        assert!(PathBuf::from(&created_path).is_file());

        let found: Vec<_> = list_skills(cwd)
            .into_iter()
            .filter(|s| s.scope == "project")
            .collect();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].name, "code-review-pro");
        assert_eq!(found[0].description, "Strict diff review rules");

        fs::write(tmp.join("AGENTS.md"), "# Repo Rules\n").unwrap();
        fs::write(tmp.join("PLAN.md"), "# Plan\n").unwrap();
        fs::create_dir_all(tmp.join(".omp").join("artifacts")).unwrap();
        fs::write(tmp.join(".omp").join("artifacts").join("design.md"), "# Design\n").unwrap();

        let docs = list_instruction_docs(cwd);
        assert!(docs.iter().any(|d| d.name == "AGENTS.md" && d.exists));
        assert!(docs.iter().any(|d| d.name == "CLAUDE.md" && !d.exists));

        let artifacts = list_workspace_artifacts(cwd);
        assert!(artifacts.iter().any(|a| a.relative_path == "PLAN.md"));
        assert!(artifacts.iter().any(|a| a.relative_path == ".omp/artifacts/design.md"));

        let _ = fs::remove_dir_all(&tmp);
    }
}
