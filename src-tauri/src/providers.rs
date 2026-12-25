use crate::omp::{augmented_path, resolve_omp_binary};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthenticatedProviderSummary {
    pub provider: String,
    pub model_count: usize,
    pub sample_models: Vec<String>,
    pub default_selector: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalCliInfo {
    pub name: String,
    pub found: bool,
    pub path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProvidersStatusResult {
    pub omp_found: bool,
    pub total_models: usize,
    pub providers: Vec<AuthenticatedProviderSummary>,
    pub local_clis: Vec<LocalCliInfo>,
    pub models_yml_path: Option<String>,
    pub models_yml_exists: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalLlmServerInfo {
    pub id: String,
    pub name: String,
    pub base_url: String,
    pub reachable: bool,
    pub models: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalProviderRegistration {
    pub provider_id: String,
    pub base_url: String,
    pub api_key: String,
    pub models: Vec<String>,
    pub context_window: Option<u32>,
    pub max_tokens: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedAgentInfo {
    pub id: String,
    pub name: String,
    pub kind: String, // "subscription" | "local_llm"
    pub installed: bool,
    pub signed_in_locally: bool,
    pub linked_in_omp: bool,
    pub model_count: usize,
    pub default_selector: Option<String>,
    pub omp_login_provider: Option<String>,
    pub import_source: Option<String>, // "claude" | "codex" | "agy"
    pub binary_path: Option<String>,
    pub status_summary: String,
    pub local_base_url: Option<String>,
    pub local_models: Vec<String>,
}

fn omp_agent_dir() -> Option<PathBuf> {
    if let Ok(custom) = std::env::var("PI_CODING_AGENT_DIR") {
        return Some(PathBuf::from(custom));
    }
    Some(dirs::home_dir()?.join(".omp").join("agent"))
}

fn models_yml_path() -> Option<PathBuf> {
    Some(omp_agent_dir()?.join("models.yml"))
}

fn find_cli_on_path(bin_base: &str) -> Option<String> {
    // npm installs CLIs on Windows as .cmd files
    let extensions: &[&str] = if cfg!(windows) {
        &[".exe", ".cmd", ".bat"]
    } else {
        &[""]
    };
    let search_path = augmented_path();
    for dir in std::env::split_paths(&search_path) {
        for ext in extensions {
            let candidate = dir.join(format!("{bin_base}{ext}"));
            if candidate.is_file() {
                return Some(candidate.to_string_lossy().to_string());
            }
        }
    }
    None
}

pub async fn get_providers_status(omp_custom_path: Option<String>) -> ProvidersStatusResult {
    let clis = ["omp", "claude", "codex", "gemini", "ollama", "lms"]
        .into_iter()
        .map(|name| {
            let found_path = if name == "omp" {
                resolve_omp_binary(omp_custom_path.as_deref())
                    .map(|p| p.to_string_lossy().to_string())
            } else {
                find_cli_on_path(name)
            };
            LocalCliInfo {
                name: name.to_string(),
                found: found_path.is_some(),
                path: found_path,
            }
        })
        .collect();

    let yml_path = models_yml_path();
    let models_yml_exists = yml_path.as_ref().map(|p| p.is_file()).unwrap_or(false);
    let models_yml_path_str = yml_path.map(|p| p.to_string_lossy().to_string());

    let Some(omp_bin) = resolve_omp_binary(omp_custom_path.as_deref()) else {
        return ProvidersStatusResult {
            omp_found: false,
            total_models: 0,
            providers: Vec::new(),
            local_clis: clis,
            models_yml_path: models_yml_path_str,
            models_yml_exists,
        };
    };

    let mut cmd = Command::new(&omp_bin);
    cmd.args(["models", "--json"])
        .env("PATH", augmented_path());
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut grouped: BTreeMap<String, Vec<(String, String)>> = BTreeMap::new();
    let mut total_models = 0usize;

    if let Ok(output) = cmd.output().await {
        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            if let Ok(val) = serde_json::from_str::<Value>(stdout.trim()) {
                if let Some(arr) = val.get("models").and_then(|v| v.as_array()) {
                    for item in arr {
                        let provider = item
                            .get("provider")
                            .and_then(|v| v.as_str())
                            .unwrap_or("unknown")
                            .to_string();
                        let id = item
                            .get("id")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let name = item
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or(&id)
                            .to_string();
                        let selector = item
                            .get("selector")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string())
                            .unwrap_or_else(|| format!("{}/{}", provider, id));
                        if !id.is_empty() {
                            total_models += 1;
                            grouped.entry(provider).or_default().push((name, selector));
                        }
                    }
                }
            }
        }
    }

    let providers = grouped
        .into_iter()
        .map(|(provider, items)| {
            let default_selector = items.first().map(|(_, s)| s.clone());
            let sample_models = items.iter().take(4).map(|(n, _)| n.clone()).collect();
            AuthenticatedProviderSummary {
                provider,
                model_count: items.len(),
                sample_models,
                default_selector,
            }
        })
        .collect();

    ProvidersStatusResult {
        omp_found: true,
        total_models,
        providers,
        local_clis: clis,
        models_yml_path: models_yml_path_str,
        models_yml_exists,
    }
}

pub async fn refresh_omp_models(omp_custom_path: Option<String>) -> Result<String, String> {
    let omp_bin = resolve_omp_binary(omp_custom_path.as_deref())
        .ok_or_else(|| "omp binary not found".to_string())?;
    let mut cmd = Command::new(&omp_bin);
    cmd.args(["models", "refresh"])
        .env("PATH", augmented_path());
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd
        .output()
        .await
        .map_err(|e| format!("Failed running omp models refresh: {}", e))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

async fn http_get_json(host: &str, port: u16, path: &str) -> Option<Value> {
    let addr = format!("{}:{}", host, port);
    let mut stream = tokio::time::timeout(Duration::from_millis(650), TcpStream::connect(&addr))
        .await
        .ok()?
        .ok()?;

    let req = format!(
        "GET {} HTTP/1.1\r\nHost: {}:{}\r\nConnection: close\r\nAccept: application/json\r\n\r\n",
        path, host, port
    );
    tokio::time::timeout(Duration::from_millis(650), stream.write_all(req.as_bytes()))
        .await
        .ok()?
        .ok()?;

    let mut raw = Vec::new();
    let _ = tokio::time::timeout(Duration::from_millis(1200), stream.read_to_end(&mut raw)).await;
    let text = String::from_utf8_lossy(&raw);
    let (_, body) = text.split_once("\r\n\r\n")?;

    // Handle chunked transfer encoding if present
    let clean_body = body.trim();
    if let Ok(v) = serde_json::from_str::<Value>(clean_body) {
        return Some(v);
    }
    if let (Some(start), Some(end)) = (clean_body.find('{'), clean_body.rfind('}')) {
        if end > start {
            return serde_json::from_str::<Value>(&clean_body[start..=end]).ok();
        }
    }
    None
}

fn parse_models_from_json(val: &Value) -> Vec<String> {
    let mut out = Vec::new();
    // OpenAI /v1/models format: { data: [{ id: "..." }] }
    if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
        for m in arr {
            if let Some(id) = m.get("id").and_then(|v| v.as_str()) {
                out.push(id.to_string());
            }
        }
    }
    // Ollama /api/tags format: { models: [{ name: "..." }] }
    if out.is_empty() {
        if let Some(arr) = val.get("models").and_then(|v| v.as_array()) {
            for m in arr {
                if let Some(name) = m
                    .get("name")
                    .or_else(|| m.get("model"))
                    .or_else(|| m.get("id"))
                    .and_then(|v| v.as_str())
                {
                    out.push(name.to_string());
                }
            }
        }
    }
    out
}

pub async fn probe_local_llms(custom_url: Option<String>) -> Vec<LocalLlmServerInfo> {
    let mut results = Vec::new();

    let (ollama_res, lmstudio_res, llamacpp_res, vllm_res) = tokio::join!(
        http_get_json("127.0.0.1", 11434, "/api/tags"),
        http_get_json("127.0.0.1", 1234, "/v1/models"),
        http_get_json("127.0.0.1", 8080, "/v1/models"),
        http_get_json("127.0.0.1", 8000, "/v1/models"),
    );

    results.push(LocalLlmServerInfo {
        id: "ollama-local".to_string(),
        name: "Ollama".to_string(),
        base_url: "http://127.0.0.1:11434/v1".to_string(),
        reachable: ollama_res.is_some(),
        models: ollama_res
            .as_ref()
            .map(parse_models_from_json)
            .unwrap_or_default(),
    });

    results.push(LocalLlmServerInfo {
        id: "lmstudio-local".to_string(),
        name: "LM Studio".to_string(),
        base_url: "http://127.0.0.1:1234/v1".to_string(),
        reachable: lmstudio_res.is_some(),
        models: lmstudio_res
            .as_ref()
            .map(parse_models_from_json)
            .unwrap_or_default(),
    });

    results.push(LocalLlmServerInfo {
        id: "llamacpp-local".to_string(),
        name: "llama.cpp server".to_string(),
        base_url: "http://127.0.0.1:8080/v1".to_string(),
        reachable: llamacpp_res.is_some(),
        models: llamacpp_res
            .as_ref()
            .map(parse_models_from_json)
            .unwrap_or_default(),
    });

    results.push(LocalLlmServerInfo {
        id: "vllm-local".to_string(),
        name: "vLLM / LocalAI".to_string(),
        base_url: "http://127.0.0.1:8000/v1".to_string(),
        reachable: vllm_res.is_some(),
        models: vllm_res
            .as_ref()
            .map(parse_models_from_json)
            .unwrap_or_default(),
    });

    if let Some(raw_url) = custom_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if let Some((host, port, clean_base)) = parse_http_host_port(raw_url) {
            let probe = http_get_json(&host, port, "/v1/models")
                .await
                .or(http_get_json(&host, port, "/api/tags").await);
            results.push(LocalLlmServerInfo {
                id: "custom-local".to_string(),
                name: format!("Custom ({}:{})", host, port),
                base_url: clean_base,
                reachable: probe.is_some(),
                models: probe.as_ref().map(parse_models_from_json).unwrap_or_default(),
            });
        }
    }

    results
}

fn parse_http_host_port(raw: &str) -> Option<(String, u16, String)> {
    let without_scheme = raw
        .strip_prefix("http://")
        .or_else(|| raw.strip_prefix("https://"))
        .unwrap_or(raw);
    let host_port = without_scheme.split('/').next()?;
    let (host, port) = if let Some((h, p)) = host_port.rsplit_once(':') {
        (h.to_string(), p.parse::<u16>().ok()?)
    } else {
        (host_port.to_string(), 80)
    };
    let clean_base = if raw.ends_with("/v1") {
        raw.to_string()
    } else {
        format!("{}/v1", raw.trim_end_matches('/'))
    };
    Some((host, port, clean_base))
}

pub fn read_models_yml() -> Result<(String, String), String> {
    let path = models_yml_path().ok_or_else(|| "Cannot determine ~/.omp/agent/models.yml".to_string())?;
    let content = if path.is_file() {
        fs::read_to_string(&path).map_err(|e| format!("Failed reading models.yml: {}", e))?
    } else {
        "providers:\n".to_string()
    };
    Ok((path.to_string_lossy().to_string(), content))
}

pub fn write_models_yml(content: &str) -> Result<String, String> {
    let path = models_yml_path().ok_or_else(|| "Cannot determine ~/.omp/agent/models.yml".to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating ~/.omp/agent: {}", e))?;
    }
    fs::write(&path, content).map_err(|e| format!("Failed writing models.yml: {}", e))?;
    Ok(path.to_string_lossy().to_string())
}

pub fn upsert_local_provider_yaml(
    existing: &str,
    reg: &LocalProviderRegistration,
) -> Result<String, String> {
    let provider_id: String = reg
        .provider_id
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    if provider_id.is_empty() {
        return Err("Provider ID cannot be empty".to_string());
    }
    if reg.base_url.trim().is_empty() {
        return Err("Base URL cannot be empty".to_string());
    }
    let clean_models: Vec<&str> = reg
        .models
        .iter()
        .map(|m| m.trim())
        .filter(|m| !m.is_empty())
        .collect();
    if clean_models.is_empty() {
        return Err("Select or enter at least one model ID".to_string());
    }

    let ctx = reg.context_window.unwrap_or(65536);
    let max_tok = reg.max_tokens.unwrap_or(8192);
    let api_key = if reg.api_key.trim().is_empty() {
        "local".to_string()
    } else {
        reg.api_key.trim().to_string()
    };

    let marker_start = format!("  # BEGIN SANGI-OMP {}", provider_id);
    let marker_end = format!("  # END SANGI-OMP {}", provider_id);

    let mut block = String::new();
    block.push_str(&marker_start);
    block.push('\n');
    block.push_str(&format!("  {}:\n", provider_id));
    block.push_str(&format!("    baseUrl: {}\n", reg.base_url.trim()));
    block.push_str("    api: openai-completions\n");
    block.push_str(&format!("    apiKey: {}\n", api_key));
    block.push_str("    models:\n");
    for m in clean_models {
        block.push_str(&format!("      - id: \"{}\"\n", m.replace('"', "\\\"")));
        block.push_str(&format!("        name: \"{} (Local)\"\n", m.replace('"', "\\\"")));
        block.push_str(&format!("        contextWindow: {}\n", ctx));
        block.push_str(&format!("        maxTokens: {}\n", max_tok));
    }
    block.push_str(&marker_end);
    block.push('\n');

    let mut base = if existing.contains("providers:") {
        existing.to_string()
    } else {
        format!("providers:\n{}", existing)
    };

    if let (Some(s_idx), Some(e_idx)) = (base.find(&marker_start), base.find(&marker_end)) {
        let after_end = e_idx + marker_end.len();
        let after_nl = if base[after_end..].starts_with('\n') {
            after_end + 1
        } else {
            after_end
        };
        base.replace_range(s_idx..after_nl, &block);
    } else {
        if !base.ends_with('\n') {
            base.push('\n');
        }
        base.push_str(&block);
    }

    Ok(base)
}

pub fn register_local_provider_in_models_yml(
    reg: LocalProviderRegistration,
) -> Result<String, String> {
    let (_, existing) = read_models_yml()?;
    let updated = upsert_local_provider_yaml(&existing, &reg)?;
    write_models_yml(&updated)
}

fn any_path_exists(paths: &[PathBuf]) -> bool {
    paths.iter().any(|p| p.exists())
}

pub async fn detect_installed_agents(omp_custom_path: Option<String>) -> Vec<DetectedAgentInfo> {
    let (status, locals) = tokio::join!(
        get_providers_status(omp_custom_path),
        probe_local_llms(None)
    );

    let home = dirs::home_dir();
    let omp_map: std::collections::HashMap<String, &AuthenticatedProviderSummary> = status
        .providers
        .iter()
        .map(|p| (p.provider.to_lowercase(), p))
        .collect();

    let mut agents: Vec<DetectedAgentInfo> = Vec::new();

    // 1. Claude Code / Claude Pro & Max
    let claude_bin = find_cli_on_path("claude");
    let claude_signed = home
        .as_ref()
        .map(|h| {
            any_path_exists(&[
                h.join(".claude").join(".credentials.json"),
                h.join(".claude.json"),
                h.join("Library")
                    .join("Application Support")
                    .join("Claude")
                    .join("config.json"),
            ])
        })
        .unwrap_or(false);
    let claude_omp = omp_map.get("anthropic").copied();
    agents.push(DetectedAgentInfo {
        id: "claude".to_string(),
        name: "Claude (Anthropic)".to_string(),
        kind: "subscription".to_string(),
        installed: claude_bin.is_some() || claude_signed || claude_omp.is_some(),
        signed_in_locally: claude_signed || claude_omp.is_some(),
        linked_in_omp: claude_omp.is_some(),
        model_count: claude_omp.map(|p| p.model_count).unwrap_or(0),
        default_selector: claude_omp.and_then(|p| p.default_selector.clone()),
        omp_login_provider: Some("anthropic".to_string()),
        import_source: Some("claude".to_string()),
        binary_path: claude_bin,
        status_summary: if let Some(p) = claude_omp {
            format!("Connected in omp · {} models ready", p.model_count)
        } else if claude_signed {
            "Claude account detected locally — click Use with Sangi to link OAuth".to_string()
        } else {
            "Sign in with Claude Pro/Max subscription".to_string()
        },
        local_base_url: None,
        local_models: Vec::new(),
    });

    // 2. OpenAI Codex / ChatGPT Plus & Pro
    let codex_bin = find_cli_on_path("codex");
    let codex_signed = home
        .as_ref()
        .map(|h| any_path_exists(&[h.join(".codex").join("auth.json"), h.join(".codex").join("config.toml")]))
        .unwrap_or(false);
    let codex_omp = omp_map
        .get("openai-codex")
        .or_else(|| omp_map.get("openai"))
        .copied();
    agents.push(DetectedAgentInfo {
        id: "codex".to_string(),
        name: "OpenAI Codex / ChatGPT".to_string(),
        kind: "subscription".to_string(),
        installed: codex_bin.is_some() || codex_signed || codex_omp.is_some(),
        signed_in_locally: codex_signed || codex_omp.is_some(),
        linked_in_omp: codex_omp.is_some(),
        model_count: codex_omp.map(|p| p.model_count).unwrap_or(0),
        default_selector: codex_omp.and_then(|p| p.default_selector.clone()),
        omp_login_provider: Some("openai-codex".to_string()),
        import_source: Some("codex".to_string()),
        binary_path: codex_bin,
        status_summary: if let Some(p) = codex_omp {
            format!("Connected in omp · {} models ready", p.model_count)
        } else if codex_signed {
            "Codex session detected locally — link to Sangi via omp OAuth".to_string()
        } else {
            "Sign in with ChatGPT Plus / Pro subscription".to_string()
        },
        local_base_url: None,
        local_models: Vec::new(),
    });

    // 3. Google AI Ultra (Gemini OAuth)
    let gemini_bin = find_cli_on_path("gemini");
    let gemini_signed = home
        .as_ref()
        .map(|h| any_path_exists(&[h.join(".gemini").join("oauth_creds.json")]))
        .unwrap_or(false);
    let gemini_omp = omp_map
        .get("google-ai-ultra")
        .or_else(|| omp_map.get("google"))
        .or_else(|| omp_map.get("google-gemini-cli"))
        .copied();
    agents.push(DetectedAgentInfo {
        id: "google-ai-ultra".to_string(),
        name: "Google AI Ultra (Gemini)".to_string(),
        kind: "subscription".to_string(),
        installed: gemini_bin.is_some() || gemini_signed || gemini_omp.is_some(),
        signed_in_locally: gemini_signed || gemini_omp.is_some(),
        linked_in_omp: gemini_omp.is_some(),
        model_count: gemini_omp.map(|p| p.model_count).unwrap_or(0),
        default_selector: gemini_omp.and_then(|p| p.default_selector.clone()),
        omp_login_provider: Some("google-ai-ultra".to_string()),
        import_source: None,
        binary_path: gemini_bin,
        status_summary: if let Some(p) = gemini_omp {
            format!("Connected in omp · {} models ready", p.model_count)
        } else if gemini_signed {
            "Google credentials detected locally — sign in via Google OAuth".to_string()
        } else {
            "Sign in with Google account (no CLI required)".to_string()
        },
        local_base_url: None,
        local_models: Vec::new(),
    });

    // 4. Antigravity CLI (AGY over ACP)
    let agy_bin = find_cli_on_path("agy");
    let agy_signed = home
        .as_ref()
        .map(|h| any_path_exists(&[h.join(".gemini").join("antigravity")]))
        .unwrap_or(false);
    let agy_omp = omp_map
        .get("antigravity-cli")
        .or_else(|| omp_map.get("google-antigravity"))
        .copied();
    agents.push(DetectedAgentInfo {
        id: "antigravity".to_string(),
        name: "Antigravity CLI (AGY)".to_string(),
        kind: "subscription".to_string(),
        installed: agy_bin.is_some() || agy_signed || agy_omp.is_some(),
        signed_in_locally: agy_signed || agy_omp.is_some(),
        linked_in_omp: agy_omp.is_some(),
        model_count: agy_omp.map(|p| p.model_count).unwrap_or(0),
        default_selector: agy_omp.and_then(|p| p.default_selector.clone()),
        omp_login_provider: Some("antigravity-cli".to_string()),
        import_source: Some("agy".to_string()),
        binary_path: agy_bin.clone(),
        status_summary: if let Some(p) = agy_omp {
            format!("Connected in omp · {} models ready", p.model_count)
        } else if agy_bin.is_some() {
            "agy CLI found — click Use with Sangi and type `yes` to connect via ACP".to_string()
        } else if agy_signed {
            "Antigravity profile detected, but `agy` CLI is not on PATH (install `agy` CLI first)"
                .to_string()
        } else {
            "Requires `agy` CLI installed & signed in (uses omp `antigravity-cli`)".to_string()
        },
        local_base_url: None,
        local_models: Vec::new(),
    });

    // 4. GitHub Copilot
    let gh_bin = find_cli_on_path("gh");
    let copilot_signed = home
        .as_ref()
        .map(|h| {
            any_path_exists(&[
                h.join(".config").join("github-copilot").join("hosts.json"),
                h.join(".config").join("github-copilot").join("apps.json"),
                h.join(".config").join("gh").join("hosts.yml"),
            ])
        })
        .unwrap_or(false);
    let copilot_omp = omp_map.get("github-copilot").copied();
    agents.push(DetectedAgentInfo {
        id: "copilot".to_string(),
        name: "GitHub Copilot".to_string(),
        kind: "subscription".to_string(),
        installed: gh_bin.is_some() || copilot_signed || copilot_omp.is_some(),
        signed_in_locally: copilot_signed || copilot_omp.is_some(),
        linked_in_omp: copilot_omp.is_some(),
        model_count: copilot_omp.map(|p| p.model_count).unwrap_or(0),
        default_selector: copilot_omp.and_then(|p| p.default_selector.clone()),
        omp_login_provider: Some("github-copilot".to_string()),
        import_source: None,
        binary_path: gh_bin,
        status_summary: if let Some(p) = copilot_omp {
            format!("Connected in omp · {} models ready", p.model_count)
        } else if copilot_signed {
            "GitHub credentials detected locally".to_string()
        } else {
            "Sign in with GitHub Copilot".to_string()
        },
        local_base_url: None,
        local_models: Vec::new(),
    });

    // 5. Local LLM Servers (Ollama, LM Studio, llama.cpp, vLLM)
    for srv in locals {
        let cli_bin = match srv.id.as_str() {
            "ollama-local" => find_cli_on_path("ollama"),
            "lmstudio-local" => find_cli_on_path("lms"),
            _ => None,
        };
        let omp_linked = omp_map.get(&srv.id).copied();
        if srv.reachable || cli_bin.is_some() || omp_linked.is_some() {
            agents.push(DetectedAgentInfo {
                id: srv.id.clone(),
                name: srv.name.clone(),
                kind: "local_llm".to_string(),
                installed: true,
                signed_in_locally: srv.reachable,
                linked_in_omp: omp_linked.is_some(),
                model_count: omp_linked
                    .map(|p| p.model_count)
                    .unwrap_or(srv.models.len()),
                default_selector: omp_linked
                    .and_then(|p| p.default_selector.clone())
                    .or_else(|| srv.models.first().map(|m| format!("{}/{}", srv.id, m))),
                omp_login_provider: None,
                import_source: None,
                binary_path: cli_bin,
                status_summary: if srv.reachable {
                    format!(
                        "Running locally at {} · {} model(s)",
                        srv.base_url,
                        srv.models.len()
                    )
                } else {
                    format!("Installed locally (start server on {})", srv.base_url)
                },
                local_base_url: Some(srv.base_url),
                local_models: srv.models,
            });
        }
    }

    agents
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parse_models_handles_openai_and_ollama_schemas() {
        let openai = json!({"data": [{"id": "qwen2.5-coder"}, {"id": "deepseek-r1"}]});
        assert_eq!(parse_models_from_json(&openai), vec!["qwen2.5-coder", "deepseek-r1"]);

        let ollama = json!({"models": [{"name": "llama3.3:latest"}, {"model": "phi4"}]});
        assert_eq!(parse_models_from_json(&ollama), vec!["llama3.3:latest", "phi4"]);
    }

    #[test]
    fn parse_http_host_port_normalizes_local_urls() {
        assert_eq!(
            parse_http_host_port("http://127.0.0.1:11434"),
            Some(("127.0.0.1".to_string(), 11434, "http://127.0.0.1:11434/v1".to_string()))
        );
        assert_eq!(
            parse_http_host_port("http://localhost:1234/v1"),
            Some(("localhost".to_string(), 1234, "http://localhost:1234/v1".to_string()))
        );
    }

    #[test]
    fn upsert_local_provider_yaml_is_idempotent_and_preserves_other_providers() {
        let reg1 = LocalProviderRegistration {
            provider_id: "ollama-local".to_string(),
            base_url: "http://127.0.0.1:11434/v1".to_string(),
            api_key: "local".to_string(),
            models: vec!["qwen2.5-coder".to_string()],
            context_window: Some(32768),
            max_tokens: Some(4096),
        };
        let yml1 = upsert_local_provider_yaml("providers:\n", &reg1).unwrap();
        assert!(yml1.contains("ollama-local:"));
        assert!(yml1.contains("qwen2.5-coder"));

        // Update same provider — must replace block, not duplicate
        let reg1_updated = LocalProviderRegistration {
            models: vec!["llama3.3".to_string()],
            ..reg1
        };
        let yml2 = upsert_local_provider_yaml(&yml1, &reg1_updated).unwrap();
        assert_eq!(yml2.matches("# BEGIN SANGI-OMP ollama-local").count(), 1);
        assert!(!yml2.contains("qwen2.5-coder"));
        assert!(yml2.contains("llama3.3"));

        // Add a second provider — first provider must remain intact
        let reg2 = LocalProviderRegistration {
            provider_id: "lmstudio-local".to_string(),
            base_url: "http://127.0.0.1:1234/v1".to_string(),
            api_key: "".to_string(),
            models: vec!["mistral-small".to_string()],
            context_window: None,
            max_tokens: None,
        };
        let yml3 = upsert_local_provider_yaml(&yml2, &reg2).unwrap();
        assert!(yml3.contains("ollama-local:"));
        assert!(yml3.contains("lmstudio-local:"));
        assert!(yml3.contains("mistral-small"));
    }

    #[test]
    fn upsert_local_provider_yaml_rejects_invalid_inputs() {
        let empty_id = LocalProviderRegistration {
            provider_id: "   ".to_string(),
            base_url: "http://127.0.0.1:11434/v1".to_string(),
            api_key: "local".to_string(),
            models: vec!["llama3".to_string()],
            context_window: None,
            max_tokens: None,
        };
        assert!(upsert_local_provider_yaml("providers:\n", &empty_id).is_err());

        let empty_models = LocalProviderRegistration {
            provider_id: "ollama-local".to_string(),
            base_url: "http://127.0.0.1:11434/v1".to_string(),
            api_key: "local".to_string(),
            models: vec!["  ".to_string()],
            context_window: None,
            max_tokens: None,
        };
        assert!(upsert_local_provider_yaml("providers:\n", &empty_models).is_err());
    }

    #[tokio::test]
    async fn detect_installed_agents_returns_core_agent_catalog() {
        let agents = detect_installed_agents(Some("/nonexistent/omp-binary".to_string())).await;
        let ids: Vec<&str> = agents.iter().map(|a| a.id.as_str()).collect();
        assert!(ids.contains(&"claude"));
        assert!(ids.contains(&"codex"));
        assert!(ids.contains(&"google-ai-ultra"));
        assert!(ids.contains(&"antigravity"));
        assert!(ids.contains(&"copilot"));

        let claude = agents.iter().find(|a| a.id == "claude").unwrap();
        assert_eq!(claude.omp_login_provider.as_deref(), Some("anthropic"));
        assert_eq!(claude.import_source.as_deref(), Some("claude"));

        let codex = agents.iter().find(|a| a.id == "codex").unwrap();
        assert_eq!(codex.omp_login_provider.as_deref(), Some("openai-codex"));
        assert_eq!(codex.import_source.as_deref(), Some("codex"));

        let google = agents.iter().find(|a| a.id == "google-ai-ultra").unwrap();
        assert_eq!(google.omp_login_provider.as_deref(), Some("google-ai-ultra"));

        let agy = agents.iter().find(|a| a.id == "antigravity").unwrap();
        assert_eq!(agy.omp_login_provider.as_deref(), Some("antigravity-cli"));
        assert_eq!(agy.import_source.as_deref(), Some("agy"));
    }
}
