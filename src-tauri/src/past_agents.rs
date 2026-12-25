//! The agents of a saved session, read from omp's files: omp itself forgets them when it exits.
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

/// omp nests the files of an agent's own agents in a folder named after it.
const MAX_DEPTH: usize = 4;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PastAgent {
    pub id: String,
    pub session_file: String,
    pub model: Option<String>,
    pub assignment: Option<String>,
    /// How its last reply ended, in omp's words: stop, error, aborted…
    pub stop_reason: Option<String>,
    pub error: Option<String>,
    pub started_at: i64,
    pub ended_at: i64,
    pub tool_count: usize,
    pub tokens: u64,
    pub cost: f64,
    /// How to go on with it, when it ran in its provider's own program.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub local: Option<Value>,
}

/// omp keeps a session's agents in a folder beside its file, with the same name.
fn agents_dir(session_file: &str) -> PathBuf {
    Path::new(session_file).with_extension("")
}

fn transcripts(dir: &Path, depth: usize, found: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() && depth < MAX_DEPTH {
            transcripts(&path, depth + 1, found);
        } else if path.extension().is_some_and(|e| e == "jsonl") {
            found.push(path);
        }
    }
}

fn records(path: &Path) -> impl Iterator<Item = Value> {
    fs::File::open(path)
        .into_iter()
        .flat_map(|file| BufReader::new(file).lines().map_while(Result::ok))
        .filter_map(|line| serde_json::from_str(&line).ok())
}

fn first_text(message: &Value) -> Option<String> {
    let content = &message["content"];
    let text = content
        .as_str()
        .or_else(|| content.as_array()?.iter().find_map(|block| block["text"].as_str()))?;
    Some(text.chars().take(2000).collect())
}

fn read_agent(path: &Path) -> Option<PastAgent> {
    let mut agent = PastAgent {
        id: path.file_stem()?.to_string_lossy().to_string(),
        session_file: path.to_string_lossy().to_string(),
        model: None,
        assignment: None,
        stop_reason: None,
        error: None,
        started_at: 0,
        ended_at: 0,
        tool_count: 0,
        tokens: 0,
        cost: 0.0,
        local: None,
    };
    let mut is_agent = false;
    for record in records(path) {
        // omp's helpers keep files here too, but only agents have this record
        if record["type"] == "session_init" {
            is_agent = true;
            agent.local = record.get("local").cloned();
        }
        if record["type"] != "message" {
            continue;
        }
        let message = &record["message"];
        if let Some(at) = message["timestamp"].as_i64() {
            if agent.started_at == 0 {
                agent.started_at = at;
            }
            agent.ended_at = at;
        }
        match message["role"].as_str() {
            Some("user") if agent.assignment.is_none() => agent.assignment = first_text(message),
            Some("assistant") => {
                if let (Some(provider), Some(model)) =
                    (message["provider"].as_str(), message["model"].as_str())
                {
                    agent.model = Some(format!("{provider}/{model}"));
                }
                agent.stop_reason = message["stopReason"].as_str().map(String::from);
                agent.error = message["errorMessage"].as_str().map(String::from);
                agent.tokens += used_tokens(&message["usage"]);
                agent.cost += message["usage"]["cost"]["total"].as_f64().unwrap_or(0.0);
                agent.tool_count += message["content"]
                    .as_array()
                    .map_or(0, |blocks| blocks.iter().filter(|b| b["type"] == "toolCall").count());
            }
            // omp's own scout and reviewer hand over their result with this tool, and stop there
            Some("toolResult") if message["toolName"] == "yield" && message["isError"] != true => {
                agent.stop_reason = Some("stop".to_string());
            }
            _ => {}
        }
    }
    is_agent.then_some(agent)
}

/// Counted like omp counts a running agent: cached reads only when nothing else is known.
fn used_tokens(usage: &Value) -> u64 {
    let sum = ["input", "output", "cacheWrite"].iter().filter_map(|key| usage[*key].as_u64()).sum();
    if sum > 0 { sum } else { usage["totalTokens"].as_u64().unwrap_or(0) }
}

/// Every agent a saved session started, oldest first.
pub fn list(session_file: &str) -> Vec<PastAgent> {
    let mut files = Vec::new();
    transcripts(&agents_dir(session_file), 0, &mut files);
    let mut agents: Vec<PastAgent> = files.iter().filter_map(|path| read_agent(path)).collect();
    agents.sort_by(|a, b| (a.started_at, &a.id).cmp(&(b.started_at, &b.id)));
    agents
}

/// The records of what one of a saved session's agents read and wrote.
pub fn messages(session_file: &str, agent_id: &str) -> Result<Vec<Value>, String> {
    let mut files = Vec::new();
    transcripts(&agents_dir(session_file), 0, &mut files);
    let file = files
        .iter()
        .find(|path| path.file_stem().is_some_and(|stem| stem.to_string_lossy() == agent_id))
        .ok_or_else(|| format!("No saved chat of {agent_id}"))?;
    Ok(records(file)
        .filter(|record| record["type"] == "message" || record["type"] == "custom_message")
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_agents_back_from_a_saved_session() {
        let root = std::env::temp_dir().join(format!("sangi_past_{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let session = root.join("2026_a.jsonl").to_string_lossy().to_string();
        assert!(list(&session).is_empty());

        let lines = |records: &[Value]| records.iter().map(|r| format!("{r}\n")).collect::<String>();
        let init = json!({"type": "session_init"});
        let task = json!({"type": "message", "message": {"role": "user", "timestamp": 10,
            "content": [{"type": "text", "text": "Check it"}]}});
        let reply = json!({"type": "message", "message": {"role": "assistant", "timestamp": 30,
            "provider": "openai-codex", "model": "gpt-6-luna", "stopReason": "error",
            "errorMessage": "429", "usage": {"input": 4, "output": 2, "cacheWrite": 1, "cacheRead": 90, "totalTokens": 97, "cost": {"total": 0.5}},
            "content": [{"type": "toolCall", "id": "1"}]}});
        let nested = root.join("2026_a").join("Qa");
        fs::create_dir_all(&nested).unwrap();
        fs::write(root.join("2026_a/Qa.jsonl"), lines(&[init.clone(), task, reply])).unwrap();
        let yields = json!({"type": "message", "message": {"role": "assistant", "stopReason": "toolUse"}});
        let handed = json!({"type": "message", "message": {"role": "toolResult", "toolName": "yield"}});
        fs::write(nested.join("Qa.Helper.jsonl"), lines(&[init, yields, handed])).unwrap();
        fs::write(root.join("2026_a/advisor.jsonl"), "{\"type\":\"session\"}\nbroken").unwrap();

        let agents = list(&session);
        assert_eq!(agents.iter().map(|a| a.id.as_str()).collect::<Vec<_>>(), ["Qa.Helper", "Qa"]);
        assert_eq!(agents[0].stop_reason.as_deref(), Some("stop"));
        let qa = &agents[1];
        assert_eq!(qa.model.as_deref(), Some("openai-codex/gpt-6-luna"));
        assert_eq!(qa.assignment.as_deref(), Some("Check it"));
        assert_eq!((qa.started_at, qa.ended_at, qa.tool_count, qa.tokens), (10, 30, 1, 7));
        assert_eq!(qa.error.as_deref(), Some("429"));
        assert_eq!(messages(&session, "Qa").unwrap().len(), 2);
        assert!(messages(&session, "../2026_a").is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
