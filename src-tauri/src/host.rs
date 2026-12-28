//! One workspace per desktop profile. The worker owns OMP and PTYs. The UI
//! holds a separate lock and may come and go without owning their handles.
use crate::{
    omp::{OmpManager, OmpStartOptions},
    terminal::TerminalManager,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    fs::{self, File},
    io,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    sync::Notify,
    time::timeout,
};

pub mod mcp;
pub mod transport;
pub use transport::{run_worker, Client};

const JOURNAL: usize = 16 * 1024 * 1024;
const TAIL: usize = 128 * 1024;
type Reply = Result<Value, String>;

#[derive(Default)]
struct Memory {
    seq: u64,
    bytes: usize,
    dropped: u64,
    events: VecDeque<(u64, usize, Value)>,
    tails: HashMap<String, String>,
    folders: HashMap<String, String>,
    snapshot: Value,
    detached: bool,
}
impl Memory {
    fn push(&mut self, topic: &str, payload: Value) {
        self.seq += 1;
        if topic == "pty-exit" {
            if let Some(id) = payload["ptyId"].as_str() {
                self.folders.remove(id);
            }
        }
        if topic == "pty-data" {
            let Some(tail) = payload["ptyId"]
                .as_str()
                .and_then(|id| self.tails.get_mut(id))
            else {
                return;
            };
            tail.push_str(payload["data"].as_str().unwrap_or_default());
            if tail.len() > TAIL {
                let mut at = tail.len() - TAIL;
                while !tail.is_char_boundary(at) {
                    at += 1
                }
                tail.drain(..at);
            }
            if self.detached {
                return;
            }
        }
        let item = json!([self.seq, topic, payload]);
        let size = item.to_string().len();
        self.bytes += size;
        self.events.push_back((self.seq, size, item));
        while self.bytes > JOURNAL && self.events.len() > 1 {
            // Keep control requests and exits even during a flood of terminal output.
            let low_priority = self.events.iter().position(|(_, _, e)| {
                matches!(e[1].as_str(), Some("pty-data" | "omp-stderr"))
                    || matches!(
                        e[2]["event"]["type"].as_str(),
                        Some("message_update" | "subagent_progress" | "subagent_event")
                    )
            });
            let Some(pos) = low_priority.or_else(|| {
                self.events.iter().position(|(_, _, e)| {
                    e[1] == "omp-event"
                        && !matches!(
                            e[2]["event"]["type"].as_str(),
                            Some(
                                "extension_ui_request"
                                    | "subagent_lifecycle"
                                    | "agent_end"
                                    | "ready"
                            )
                        )
                })
            }) else {
                break;
            };
            let (seq, n, _) = self.events.remove(pos).unwrap();
            self.bytes -= n;
            self.dropped = self.dropped.max(seq);
        }
    }
    fn read(&mut self, after: u64) -> Value {
        while self.events.front().is_some_and(|e| e.0 <= after) {
            self.bytes -= self.events.pop_front().unwrap().1;
        }
        let mut bytes = 0;
        let batch: Vec<_> = self
            .events
            .iter()
            .take_while(|e| {
                let keep = bytes < 512 * 1024;
                bytes += e.1;
                keep
            })
            .map(|e| &e.2)
            .collect();
        let gap = self.dropped > after;
        self.dropped = 0;
        json!({"events":batch,"gap":gap})
    }
}
#[derive(Default, Clone)]
pub struct Events {
    memory: Arc<Mutex<Memory>>,
    ready: Arc<Notify>,
}
impl Events {
    // The UI normally handles tool approvals. While detached, only a
    // session explicitly in Bypass can approve a structured tool request.
    // Questions, browser operations and all other modes wait for the UI.
    pub fn detached_approval(&self, id: &str, event: &Value) -> Option<Value> {
        if event["type"] != "extension_ui_request"
            || event["method"] != "select"
            || event["approval"] != true
            || !event["title"]
                .as_str()?
                .strip_prefix("Allow tool: ")?
                .starts_with(|c: char| !c.is_whitespace())
            || !event["options"].as_array()?.iter().any(|v| v == "Approve")
        {
            return None;
        }
        let request = event["id"].as_str()?;
        let state = self.memory.lock().unwrap();
        if !state.detached {
            return None;
        }
        let tab = state.snapshot["tabs"]
            .as_array()?
            .iter()
            .find(|tab| tab["id"] == id)?;
        (tab["permissionMode"] == "yolo")
            .then(|| json!({"type":"extension_ui_response","id":request,"value":"Approve"}))
    }

    pub fn emit(&self, topic: &str, payload: impl Serialize) -> serde_json::Result<()> {
        self.memory
            .lock()
            .unwrap()
            .push(topic, serde_json::to_value(payload)?);
        self.ready.notify_one();
        Ok(())
    }
}
#[derive(Deserialize, Serialize, Debug)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Request {
    McpCall {
        call: Value,
    },
    McpClaim {
        ticket: u64,
    },
    McpReply {
        ticket: u64,
        result: Reply,
    },
    Attach,
    Read {
        after: u64,
    },
    Detach {
        snapshot: Value,
    },
    StopAll,
    Start {
        options: Box<OmpStartOptions>,
    },
    Stop {
        instance_id: String,
    },
    Send {
        instance_id: String,
        payload: Value,
    },
    Shell {
        pty_id: String,
        cwd: String,
        cols: u16,
        rows: u16,
    },
    Write {
        pty_id: String,
        data: String,
    },
    Resize {
        pty_id: String,
        cols: u16,
        rows: u16,
    },
    Kill {
        pty_id: String,
    },
}
#[derive(Default)]
struct Host {
    bridge: mcp::Bridge,
    events: Events,
    omp: OmpManager,
    terminals: TerminalManager,
    lifecycle: tokio::sync::Mutex<()>,
}
impl Host {
    async fn handle(&self, req: Request) -> Reply {
        use Request::*;
        match req {
            McpCall { call } => return self.bridge.call(&self.events, call).await,
            McpClaim { ticket } => return self.bridge.claim(ticket),
            McpReply { ticket, result } => self.bridge.finish(ticket, result),
            Attach => {
                self.bridge.clear();
                let running = self.omp.list_running().await;
                let mut s = self.events.memory.lock().unwrap();
                s.detached = false;
                let snapshot = s.snapshot.take();
                return Ok(
                    json!({"snapshot":snapshot,"running":running,"tails":s.tails,"folders":s.folders,"seq":s.seq}),
                );
            }
            Read { after } => {
                let wake = self.events.ready.notified();
                if !self
                    .events
                    .memory
                    .lock()
                    .unwrap()
                    .events
                    .back()
                    .is_some_and(|e| e.0 > after)
                {
                    let _ = timeout(Duration::from_secs(2), wake).await;
                }
                return Ok(self.events.memory.lock().unwrap().read(after));
            }
            Detach { snapshot } => {
                self.bridge.clear();
                let mut s = self.events.memory.lock().unwrap();
                s.snapshot = snapshot;
                s.detached = true;
            }
            StopAll => {
                self.bridge.clear();
                let _guard = self.lifecycle.lock().await;
                self.terminals.kill_all();
                self.omp.stop_all().await;
                *self.events.memory.lock().unwrap() = Memory::default();
            }
            Start { options } => {
                let _guard = self.lifecycle.lock().await;
                let result = self.omp.start(self.events.clone(), *options).await?;
                return Ok(json!(result));
            }
            Stop { instance_id } => {
                let _guard = self.lifecycle.lock().await;
                self.omp.stop(&instance_id).await?;
            }
            Send {
                instance_id,
                payload,
            } => self.omp.send_rpc(&instance_id, payload).await?,
            Shell {
                pty_id,
                cwd,
                cols,
                rows,
            } => {
                let _guard = self.lifecycle.lock().await;
                {
                    let mut s = self.events.memory.lock().unwrap();
                    if s.tails.contains_key(&pty_id) {
                        // A shell that ended while away must never be restarted implicitly.
                        return Ok(json!(false));
                    }
                    s.folders.insert(pty_id.clone(), cwd.clone());
                    s.tails.insert(pty_id.clone(), String::new());
                }
                if let Err(e) =
                    self.terminals
                        .spawn(self.events.clone(), pty_id.clone(), cwd, cols, rows)
                {
                    let mut state = self.events.memory.lock().unwrap();
                    state.tails.remove(&pty_id);
                    state.folders.remove(&pty_id);
                    return Err(e);
                }
                return Ok(json!(true));
            }
            Write { pty_id, data } => self.terminals.write(&pty_id, &data)?,
            Resize { pty_id, cols, rows } => self.terminals.resize(&pty_id, cols, rows)?,
            Kill { pty_id } => {
                let _guard = self.lifecycle.lock().await;
                self.terminals.kill(&pty_id)?;
                let mut state = self.events.memory.lock().unwrap();
                state.tails.remove(&pty_id);
                state.folders.remove(&pty_id);
            }
        }
        Ok(Value::Null)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_detached_bypass_can_answer_a_tool_request() {
        let bus = Events::default();
        let request = json!({"type":"extension_ui_request","method":"select","title":"Allow tool: read","id":"ok","approval":true,"options":["Approve","Deny"]});
        for mode in ["ask", "plan", "auto_edits", "yolo"] {
            let mut state = bus.memory.lock().unwrap();
            state.snapshot = json!({"tabs":[{"id":"a","permissionMode":mode}]});
            state.detached = true;
            drop(state);
            assert_eq!(
                bus.detached_approval("a", &request).is_some(),
                mode == "yolo"
            );
            assert!(bus.detached_approval("b", &request).is_none());
        }
        let mut custom = request.clone();
        custom["approval"] = json!(false);
        assert!(bus.detached_approval("a", &custom).is_none());
        bus.memory.lock().unwrap().detached = false;
        assert!(bus.detached_approval("a", &request).is_none());
    }
    #[test]
    fn replay_starts_after_last_rendered_event_and_skips_detached_pty_output() {
        let mut s = Memory::default();
        s.push("omp-event", json!({"event":{"type":"ready"}}));
        s.tails.insert("term".to_owned(), String::new());
        s.detached = true;
        s.push("pty-data", json!({"ptyId":"term","data":"山".repeat(TAIL)}));
        s.push(
            "omp-event",
            json!({"event":{"type":"extension_ui_request","id":"pending"}}),
        );
        s.push("pty-exit", json!({"ptyId":"term"}));
        assert!(s.tails["term"].len() <= TAIL);
        assert!(s.tails["term"].ends_with("山"));
        let batch = s.read(1);
        assert_eq!(batch["events"].as_array().unwrap().len(), 2);
        assert_eq!(batch["events"][0][2]["event"]["id"], "pending");
        assert_eq!(s.read(1), batch);
        assert_eq!(s.read(4)["events"], json!([]));
    }
}
