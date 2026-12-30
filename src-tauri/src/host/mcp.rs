//! Stdio only. A tool request never owns the desktop lease or starts a worker.
use super::*;
use std::io::{BufRead, Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::sync::oneshot;

struct Pending {
    call: Option<Value>,
    tx: oneshot::Sender<Reply>,
}

#[derive(Default)]
pub(super) struct Bridge {
    next: AtomicU64,
    pending: Mutex<HashMap<u64, Pending>>,
}
impl Bridge {
    pub(super) async fn call(&self, events: &Events, call: Value) -> Reply {
        let ticket = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        {
            let mut queue = self.pending.lock().unwrap();
            if queue.len() >= 16 || events.memory.lock().unwrap().detached {
                return Err("Workspace busy or closed. Open Sangi and try again.".into());
            }
            queue.insert(
                ticket,
                Pending {
                    call: Some(call),
                    tx,
                },
            );
            // Only a number goes into the replay journal. An expired call
            // cannot be executed on a subsequent attach.
            events.emit("mcp-call", ticket).unwrap();
        }
        let result = timeout(Duration::from_secs(18), rx).await;
        self.pending.lock().unwrap().remove(&ticket);
        result
            .ok()
            .and_then(Result::ok)
            .unwrap_or_else(|| Err("No reply. Check Sangi status before retrying.".into()))
    }
    pub(super) fn claim(&self, ticket: u64) -> Reply {
        self.pending
            .lock()
            .unwrap()
            .get_mut(&ticket)
            .and_then(|p| p.call.take())
            .ok_or("Expired request".into())
    }
    pub(super) fn finish(&self, ticket: u64, result: Reply) {
        if let Some(p) = self.pending.lock().unwrap().remove(&ticket) {
            let _ = p.tx.send(result);
        }
    }
    pub(super) fn clear(&self) {
        self.pending.lock().unwrap().clear();
    }
}

/// The copy of Sangi in an Applications folder, for when the one that runs is not there to stay.
#[cfg(any(target_os = "macos", test))]
fn installed_mac_app(home: Option<PathBuf>, exists: impl Fn(&Path) -> bool) -> Option<PathBuf> {
    [Some(PathBuf::from("/")), home]
        .into_iter()
        .flatten()
        .map(|root| root.join("Applications/Sangi-omp.app/Contents/MacOS/sangi-omp"))
        .find(|exe| exists(exe))
}

#[tauri::command]
pub fn mcp_setup(app: tauri::AppHandle) -> Reply {
    let mut exe = std::env::current_exe().map_err(|e| e.to_string())?;
    // An AppImage mount disappears when the desktop exits.
    if cfg!(target_os = "linux") {
        if let Some(image) = std::env::var_os("APPIMAGE")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute() && p.is_file())
        {
            exe = image;
        }
    }
    #[cfg(target_os = "macos")]
    if crate::updates::is_passing_copy(&exe) {
        exe = installed_mac_app(dirs::home_dir(), Path::is_file)
            .ok_or("Move Sangi to your Applications folder and open it from there. Then copy the setup for your client.")?;
    }
    let installed = |subdir: &str, name: &str| {
        dirs::home_dir()
            .map(|home| {
                home.join(subdir)
                    .join(format!("{name}{}", std::env::consts::EXE_SUFFIX))
            })
            .filter(|path| path.is_file())
    };
    Ok(json!({
        "command": exe,
        "args": ["--mcp",transport::workspace_dir(&app)?],
        "windows": cfg!(windows),
        "agy": installed(".gemini/bin","agy"),
        "claude": installed(".local/bin","claude"),
    }))
}

fn tools() -> Vec<Value> {
    let session = json!({"type":"string","description":"Opaque id from list_sessions"});
    let project = json!({"type":"string","description":"Exact folder from list_projects"});
    let message = json!({"type":"string","maxLength":16000});
    let steps = json!({"type":"array","minItems":1,"maxItems":12,"items":{"type":"object","required":["name","task","after"],"additionalProperties":false,"properties":{
        "name":{"type":"string"},"task":message,"after":{"type":"array","items":{"type":"string"},"description":"Earlier step names required first, or [] for parallel work"}
    }}});
    let mut list = Vec::new();
    let mut tool = |name: &str, description: &str, properties: Value, read: bool| {
        let required: Vec<_> = properties.as_object().unwrap().keys().collect();
        list.push(json!({"name":name,"description":description,"annotations":{"readOnlyHint":read},
            "inputSchema":{"type":"object","properties":properties,"required":required,"additionalProperties":false}}));
    };
    tool(
        "list_projects",
        "Folders shared by the open Sangi desktop",
        json!({}),
        true,
    );
    tool(
        "list_sessions",
        "Open chats and runs in one shared folder",
        json!({"project":project}),
        true,
    );
    tool(
        "get_events",
        "Read recent events and cursor",
        json!({}),
        true,
    );
    tool(
        "wait_for_event",
        "Wait up to 12 seconds after a cursor from get_events. Retry using returned cursor.",
        json!({"after":{"type":"integer","minimum":0}}),
        true,
    );
    tool(
        "get_usage",
        "Current workload and reported token and cost totals for open sessions",
        json!({}),
        true,
    );
    tool(
        "read_artifact",
        "Read one listed tool result, patch or screenshot",
        json!({"session":session,"artifact":{"type":"string"}}),
        true,
    );
    for (name, desc) in [
        (
            "get_status",
            "Current run, permissions and pending approvals",
        ),
        (
            "read_messages",
            "Recent visible conversation text, excluding reasoning and tool output",
        ),
        ("list_agents", "Agent names and progress"),
        ("get_changes", "Git file changes in the session folder"),
        (
            "list_artifacts",
            "Tool results, patches and screenshots from the chat",
        ),
        (
            "resume_session",
            "Restart a disconnected session with a saved transcript",
        ),
        ("cancel_task", "Stop the running lead and its agents"),
    ] {
        tool(
            name,
            desc,
            json!({"session":session}),
            !matches!(name, "cancel_task" | "resume_session"),
        );
    }
    tool(
        "set_permission_mode",
        "Change one ready session's permissions. Requires project opt-in. Auto accepts workspace edits. Bypass runs tools without asking and requires additional opt-in. Resolve pending requests in Sangi first.",
        json!({"session":session,"mode":{"type":"string","enum":["ask","plan","auto","bypass"]}}),
        false,
    );
    let agent = json!({"type":"string","description":"Agent id from list_agents"});
    tool(
        "redirect_agent",
        "Steer an OMP agent or relay a follow-up through its lead",
        json!({"session":session,"agent":agent,"message":message}),
        false,
    );
    tool(
        "cancel_agent",
        "Cancel one running OMP agent",
        json!({"session":session,"agent":agent}),
        false,
    );
    for name in ["send_prompt", "send_feedback"] {
        tool(name,"Dispatch plain text to a session. Feedback steers an active run. Check get_status for progress.",json!({"session":session,"message":message}),false);
    }
    tool(
        "start_orchestration",
        "Start an Ask-mode OMP workflow. List dependencies before dependents and use after for ordering.",
        json!({"project":project,"goal":message,"tasks":steps}),
        false,
    );
    list
}

const URI: &str = "sangi://events";
fn output(value: &Value) -> io::Result<()> {
    let mut out = io::stdout().lock();
    writeln!(out, "{value}")?;
    out.flush()
}
async fn forward(dir: &Path, call: Value) -> Reply {
    let reply = async {
        let key: [u8; 64] = fs::read(dir.join("key"))?
            .try_into()
            .map_err(|_| io::Error::other("Invalid key"))?;
        transport::exchange(&key, &Request::McpCall { call }).await
    };
    match timeout(Duration::from_secs(22), reply).await {
        Ok(Ok(r)) => r,
        _ => Err(
            "Cannot reach Sangi. Check the desktop and project sharing settings before retrying."
                .into(),
        ),
    }
}
async fn subscribe(dir: PathBuf, client: String, mut cursor: u64) {
    loop {
        let call = json!({"name":"wait_for_event","args":{"after":cursor},"client":client});
        match forward(&dir, call).await {
            Ok(result) => {
                let next = result["cursor"].as_u64().unwrap_or(cursor);
                if next!=cursor && output(&json!({"jsonrpc":"2.0","method":"notifications/resources/updated","params":{"uri":URI}})).is_err(){break;}
                cursor = next;
            }
            Err(_) => tokio::time::sleep(Duration::from_secs(3)).await,
        }
    }
}
async fn respond(
    req: Value,
    dir: &Path,
    client: &mut String,
    subscription: &mut Option<tokio::task::JoinHandle<()>>,
) -> Option<Value> {
    let id = req.get("id")?;
    let error = |code: i32, message: &str| json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}});
    if req["jsonrpc"] != "2.0" {
        return Some(error(-32600, "Invalid request"));
    }
    let p = &req["params"];
    let result = match req["method"].as_str() {
        Some("initialize") => {
            *client = p["clientInfo"]["name"]
                .as_str()
                .unwrap_or("MCP")
                .chars()
                .take(60)
                .collect();
            let version = match p["protocolVersion"].as_str() {
                Some(v @ ("2024-11-05" | "2025-03-26" | "2025-06-18" | "2025-11-25")) => v,
                _ => "2025-11-25",
            };
            json!({"protocolVersion":version,"capabilities":{"tools":{},"resources":{"subscribe":true}},"serverInfo":{"name":"sangi","version":env!("CARGO_PKG_VERSION")}})
        }
        Some("ping") => json!({}),
        Some("resources/list") => {
            json!({"resources":[{"uri":URI,"name":"Sangi run events","mimeType":"application/json"}]})
        }
        Some("resources/templates/list") => json!({"resourceTemplates":[]}),
        Some(method @ ("resources/read" | "resources/subscribe" | "resources/unsubscribe")) => {
            if p["uri"] != URI {
                return Some(error(-32002, "Unknown resource"));
            }
            if method == "resources/unsubscribe" {
                if let Some(old) = subscription.take() {
                    old.abort();
                }
                json!({})
            } else {
                let state = match forward(
                    dir,
                    json!({"name":"get_events","args":{},"client":client}),
                )
                .await
                {
                    Ok(v) => v,
                    Err(e) => return Some(error(-32000, &e)),
                };
                if method == "resources/read" {
                    json!({"contents":[{"uri":URI,"mimeType":"application/json","text":state.to_string()}]})
                } else {
                    if let Some(old) = subscription.take() {
                        old.abort();
                    }
                    *subscription = Some(tokio::spawn(subscribe(
                        dir.to_owned(),
                        client.clone(),
                        state["cursor"].as_u64().unwrap_or(0),
                    )));
                    json!({})
                }
            }
        }
        Some("tools/list") => json!({"tools":tools()}),
        Some("tools/call") => {
            let Some(tool) = tools().into_iter().find(|t| t["name"] == p["name"]) else {
                return Some(error(-32602, "Unknown tool"));
            };
            let args = p.get("arguments").cloned().unwrap_or(json!({}));
            let schema = tool["inputSchema"]["properties"].as_object().unwrap();
            if !args.as_object().is_some_and(|a| {
                a.len() == schema.len() && schema.keys().all(|k| a.contains_key(k))
            }) {
                return Some(error(-32602, "Invalid tool arguments"));
            }
            let call = json!({"name":p["name"],"args":args,"client":client});
            match forward(dir, call).await {
                Ok(v) if v["image"].is_string() => {
                    json!({"content":[{"type":"image","data":v["image"],"mimeType":v["mimeType"]}]})
                }
                Ok(v) => json!({"content":[{"type":"text","text":v.to_string()}]}),
                Err(e) => json!({"isError":true,"content":[{"type":"text","text":e}]}),
            }
        }
        _ => return Some(error(-32601, "Unknown method")),
    };
    Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
}

pub fn run() -> bool {
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(std::ffi::OsStr::new("--mcp")) {
        return false;
    }
    let Some(dir) = args.next().map(PathBuf::from) else {
        return true;
    };
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(1)
        .enable_all()
        .build()
        .unwrap();
    let mut client = String::new();
    let mut input = io::stdin().lock();
    let mut subscription = None;
    loop {
        let mut line = Vec::new();
        if !matches!(
            input.by_ref().take(256 * 1024).read_until(b'\n', &mut line),
            Ok(1..)
        ) || !line.ends_with(b"\n")
        {
            break;
        }
        let reply = match serde_json::from_slice(&line) {
            Ok(req) => rt.block_on(respond(req, &dir, &mut client, &mut subscription)),
            Err(_) => Some(
                json!({"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}),
            ),
        };
        if let Some(reply) = reply {
            if output(&reply).is_err() {
                break;
            }
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn expired_tickets_do_not_replay() {
        let events = Events::default();
        let bridge = Bridge::default();
        let work = bridge.call(&events, json!({"name":"send_prompt"}));
        let desktop = async {
            events.ready.notified().await;
            assert_eq!(bridge.claim(0).unwrap()["name"], "send_prompt");
            assert!(bridge.claim(0).is_err());
            bridge.clear();
        };
        let (result, _) = tokio::join!(work, desktop);
        assert!(result.is_err());
        assert!(bridge.claim(0).is_err());
        events.memory.lock().unwrap().detached = true;
        assert!(bridge.call(&events, json!({})).await.is_err());
    }

    #[test]
    fn clients_get_the_mac_app_that_stays() {
        let app = "Applications/Sangi-omp.app/Contents/MacOS/sangi-omp";
        let (shared, own) = (Path::new("/").join(app), Path::new("/Users/me").join(app));
        let find = |there: &[&PathBuf]| {
            installed_mac_app(Some("/Users/me".into()), |exe| there.iter().any(|p| *p == exe))
        };
        assert_eq!(find(&[&shared, &own]), Some(shared.clone()));
        assert_eq!(find(&[&own]), Some(own.clone()));
        assert_eq!(find(&[]), None);
    }

    #[tokio::test]
    async fn stdio_discovery_does_not_start_a_workspace() {
        let mut client = String::new();
        let mut sub = None;
        let dir = Path::new("");
        for (method, expected) in [("tools/list", "tools"), ("resources/list", "resources")] {
            let response = respond(
                json!({"jsonrpc":"2.0","id":42,"method":method}),
                dir,
                &mut client,
                &mut sub,
            )
            .await
            .unwrap();
            assert_eq!(response["id"], 42);
            assert!(!response["result"][expected].as_array().unwrap().is_empty());
        }
        let denied = respond(
            json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"shell"}}),
            dir,
            &mut client,
            &mut sub,
        )
        .await
        .unwrap();
        assert_eq!(denied["error"]["code"], -32602);
    }
}
