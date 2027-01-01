//! One workspace per desktop profile. The worker owns OMP and PTYs. The UI
//! holds a separate lock and may come and go without owning their handles.
use crate::{
    omp::{OmpManager, OmpStartOptions},
    session_files::{self, SessionAgent},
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
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    sync::{Notify, OwnedMutexGuard},
    time::timeout,
};

pub mod mcp;
pub mod transport;
pub use transport::{run_worker, Client};

const JOURNAL: usize = 16 * 1024 * 1024;
const TAIL: usize = 128 * 1024;
/// The window asks for events all the time. Without a question for this long it is hidden and
/// put to sleep by the system, or stuck.
const SILENCE: Duration = Duration::from_secs(15);
type Reply = Result<Value, String>;

#[derive(Default)]
struct Memory {
    seq: u64,
    bytes: usize,
    dropped: u64,
    affected: HashMap<String, u64>,
    /// The last event that had to be left out, for a window that starts over from the snapshot.
    lost: u64,
    events: VecDeque<(u64, usize, Value)>,
    tails: HashMap<String, String>,
    folders: HashMap<String, String>,
    /// The state of the window: as it left it, or its last checkpoint while it is open.
    snapshot: Value,
    /// Whether something in that state goes on without the window.
    busy: bool,
    /// A window is open and has not said that it leaves.
    attached: bool,
    detached: bool,
    read_to: u64,
    last_read: Option<Instant>,
}
impl Memory {
    /// Events the saved state already contains are not needed any more.
    fn release(&mut self, upto: u64) {
        while self.events.front().is_some_and(|e| e.0 <= upto) {
            self.bytes -= self.events.pop_front().unwrap().1;
        }
    }
    fn save(&mut self, snapshot: Value) {
        self.release(snapshot["cursor"].as_u64().unwrap_or(0));
        self.snapshot = snapshot;
    }
    /// Keeps the state of an open window. A tab that did not change comes as its ID only.
    fn checkpoint(&mut self, mut snapshot: Value, busy: bool) -> Result<(), String> {
        // It can overtake the window's leaving, whose snapshot is newer
        if !self.attached {
            return Ok(());
        }
        for tab in snapshot["tabs"].as_array_mut().into_iter().flatten() {
            if let Some(id) = tab.as_str() {
                let known = self.snapshot["tabs"].as_array().into_iter().flatten();
                *tab = known
                    .filter(|t| t["id"] == id)
                    .map(Value::clone)
                    .next()
                    .ok_or("Unknown tab in the checkpoint")?;
            }
        }
        self.save(snapshot);
        self.busy = busy;
        Ok(())
    }
    /// Nobody answers requests: the window left, or does not run at the moment.
    fn unattended(&self) -> bool {
        self.detached || self.last_read.is_some_and(|at| at.elapsed() > SILENCE)
    }
    fn bypasses(&self, instance: &str) -> bool {
        let tabs = self.snapshot["tabs"].as_array();
        tabs.into_iter()
            .flatten()
            .any(|tab| tab["id"] == instance && tab["permissionMode"] == "yolo")
    }
    /// An answered request is not asked again by a window that starts over from its checkpoint.
    fn answered(&mut self, instance: &str, reply: &Value) {
        if !matches!(
            reply["type"].as_str(),
            Some("extension_ui_response" | "host_tool_result")
        ) {
            return;
        }
        let asked = self.events.iter().position(|(_, _, e)| {
            e[1] == "omp-event"
                && e[2]["instanceId"] == instance
                && e[2]["event"]["id"] == reply["id"]
                && matches!(
                    e[2]["event"]["type"].as_str(),
                    Some("extension_ui_request" | "host_tool_call")
                )
        });
        if let Some(event) = asked.and_then(|at| self.events.remove(at)) {
            self.bytes -= event.1;
        }
    }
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
            let (seq, n, item) = self.events.remove(pos).unwrap();
            // Terminal traffic and diagnostics do not invalidate a chat.
            if item[1] == "omp-event" {
                if let Some(id) = item[2]["instanceId"].as_str() {
                    let last = self.affected.entry(id.to_owned()).or_default();
                    *last = (*last).max(seq);
                }
            }
            self.bytes -= n;
            self.dropped = self.dropped.max(seq);
            self.lost = self.lost.max(seq);
        }
    }
    /// History replies belong to one window's pending requests. Once acknowledged,
    /// replaying them cannot restore a chat and would crowd live events out.
    fn read(&mut self, after: u64) -> Value {
        self.events.retain(|(seq, size, item)| {
            if *seq <= after && item[1] == "omp-event"
                && item[2]["event"]["type"] == "response"
                && matches!(item[2]["event"]["command"].as_str(), Some("get_messages_page" | "get_messages"))
            {
                self.bytes -= size;
                return false;
            }
            true
        });
        let mut bytes = 0;
        let batch: Vec<_> = self
            .events
            .range(self.events.partition_point(|e| e.0 <= after)..)
            .take_while(|e| {
                let keep = bytes < 512 * 1024;
                bytes += e.1;
                keep
            })
            .map(|e| &e.2)
            .collect();
        let gap = self.dropped > after;
        self.dropped = 0;
        let affected: Vec<_> = self.affected.drain()
            .filter_map(|(id, seq)| (seq > after).then_some(id))
            .collect();
        json!({"events":batch,"gap":gap,"affected":affected})
    }
}
#[derive(Default, Clone)]
pub struct Events {
    memory: Arc<Mutex<Memory>>,
    ready: Arc<Notify>,
}
impl Events {
    // The UI normally handles tool approvals. While it is away or asleep, only
    // a session explicitly in Bypass can approve a structured tool request.
    // Questions, browser operations and all other modes wait for the UI.
    pub fn unattended_approval(&self, id: &str, event: &Value) -> Option<Value> {
        let reply = approval(event)?;
        let state = self.memory.lock().unwrap();
        (state.unattended() && state.bypasses(id)).then_some(reply)
    }

    /// The same for requests that came just before the UI went away.
    fn overdue_approvals(&self) -> Vec<(String, Value)> {
        let mut state = self.memory.lock().unwrap();
        if !state.unattended() {
            return Vec::new();
        }
        let unread = state.events.partition_point(|e| e.0 <= state.read_to);
        let mut replies = Vec::new();
        for (_, _, e) in state.events.range(unread..) {
            let Some(id) = e[2]["instanceId"].as_str().filter(|_| e[1] == "omp-event") else {
                continue;
            };
            if let Some(reply) = approval(&e[2]["event"]).filter(|_| state.bypasses(id)) {
                replies.push((id.to_owned(), reply));
            }
        }
        for (id, reply) in &replies {
            state.answered(id, reply);
        }
        replies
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
/// The approval of a request to run a tool, or nothing for any other event.
fn approval(event: &Value) -> Option<Value> {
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
    Some(json!({"type":"extension_ui_response","id":request,"value":"Approve"}))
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
    /// The state of the window while it is open, for when it ends without a word.
    Checkpoint {
        snapshot: Value,
        busy: bool,
        /// Whether agents are at work, which only the desktop needs to know.
        working: bool,
    },
    Detach {
        snapshot: Value,
    },
    /// The system ends the desktop, which could not save anything itself.
    Leave,
    StopAll,
    Start {
        options: Box<OmpStartOptions>,
    },
    Stop {
        instance_id: String,
    },
    UpdateAgents {
        instance_id: String,
        agents: Vec<SessionAgent>,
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
    lifecycle: Arc<tokio::sync::Mutex<()>>,
}
impl Host {
    /// What the window does when it is closed, from its last checkpoint. Does nothing when it
    /// has done so itself.
    async fn leave(&self, _guard: OwnedMutexGuard<()>) {
        {
            let mut s = self.events.memory.lock().unwrap();
            if !s.attached {
                return;
            }
            s.attached = false;
            s.detached = true;
        }
        self.bridge.clear();
        if !self.events.memory.lock().unwrap().busy {
            self.stop_all().await;
        }
    }
    async fn stop_all(&self) {
        self.terminals.kill_all();
        self.omp.stop_all().await;
        *self.events.memory.lock().unwrap() = Memory::default();
    }
    async fn approve_overdue(&self) {
        for (id, reply) in self.events.overdue_approvals() {
            let _ = self.omp.send_rpc(&id, reply).await;
        }
    }
    async fn handle(&self, req: Request) -> Reply {
        use Request::*;
        match req {
            McpCall { call } => return self.bridge.call(&self.events, call).await,
            McpClaim { ticket } => return self.bridge.claim(ticket),
            McpReply { ticket, result } => self.bridge.finish(ticket, result),
            Attach => {
                self.bridge.clear();
                // A session that is starting or stopping is counted once that is over
                let _guard = self.lifecycle.lock().await;
                let running = self.omp.list_running().await;
                let mut s = self.events.memory.lock().unwrap();
                if s.snapshot.is_null() {
                    let seen = s.read_to;
                    s.release(seen);
                } else {
                    // The window goes on from this state, so what is missing since then counts again
                    s.dropped = s.lost;
                    // Dropped events may predate this window. Pending requests
                    // belonged to the old window, so restore from its checkpoint.
                    if s.lost > s.snapshot["cursor"].as_u64().unwrap_or(0) {
                        let lost = s.lost;
                        for (id, _) in &running {
                            s.affected.insert(id.clone(), lost);
                        }
                    }
                }
                s.read_to = s.snapshot["cursor"].as_u64().unwrap_or(0);
                s.last_read = Some(Instant::now());
                s.detached = false;
                s.attached = true;
                // Until its first checkpoint says otherwise
                s.busy = true;
                return Ok(
                    json!({"snapshot":s.snapshot,"running":running,"tails":s.tails,"folders":s.folders,"seq":s.seq}),
                );
            }
            Read { after } => {
                let wake = self.events.ready.notified();
                let waiting = {
                    let mut s = self.events.memory.lock().unwrap();
                    s.read_to = after;
                    s.last_read = Some(Instant::now());
                    s.events.back().is_none_or(|e| e.0 <= after)
                };
                if waiting {
                    let _ = timeout(Duration::from_secs(2), wake).await;
                }
                return Ok(self.events.memory.lock().unwrap().read(after));
            }
            Checkpoint { snapshot, busy, .. } => {
                self.events.memory.lock().unwrap().checkpoint(snapshot, busy)?
            }
            Detach { snapshot } => {
                self.bridge.clear();
                let mut s = self.events.memory.lock().unwrap();
                s.save(snapshot);
                s.attached = false;
                s.detached = true;
            }
            Leave => {
                let guard = self.lifecycle.clone().lock_owned().await;
                self.leave(guard).await;
            }
            StopAll => {
                self.bridge.clear();
                let _guard = self.lifecycle.lock().await;
                self.stop_all().await;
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
            UpdateAgents {
                instance_id,
                agents,
            } => session_files::update_agents(&instance_id, &agents).map_err(|e| e.to_string())?,
            Send {
                instance_id,
                payload,
            } => {
                self.events.memory.lock().unwrap().answered(&instance_id, &payload);
                self.omp.send_rpc(&instance_id, payload).await?
            }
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
                bus.unattended_approval("a", &request).is_some(),
                mode == "yolo"
            );
            assert!(bus.unattended_approval("b", &request).is_none());
        }
        let mut custom = request.clone();
        custom["approval"] = json!(false);
        assert!(bus.unattended_approval("a", &custom).is_none());
        bus.memory.lock().unwrap().detached = false;
        assert!(bus.unattended_approval("a", &request).is_none());
    }
    fn asks(id: &str) -> Value {
        json!({"instanceId":"a","event":{"type":"extension_ui_request","method":"select","title":"Allow tool: read","id":id,"approval":true,"options":["Approve","Deny"]}})
    }
    #[test]
    fn a_silent_window_lets_bypass_go_on() {
        let bus = Events::default();
        {
            let mut s = bus.memory.lock().unwrap();
            s.attached = true;
            s.checkpoint(json!({"tabs":[{"id":"a","permissionMode":"yolo"}]}), true)
                .unwrap();
            s.push("omp-event", asks("read"));
            s.push("omp-event", asks("waiting"));
            s.read_to = 1;
            s.last_read = Some(Instant::now());
        }
        assert!(bus.unattended_approval("a", &asks("new")["event"]).is_none());
        assert!(bus.overdue_approvals().is_empty());
        let Some(long_ago) = Instant::now().checked_sub(SILENCE * 2) else {
            return;
        };
        bus.memory.lock().unwrap().last_read = Some(long_ago);
        assert!(bus.unattended_approval("a", &asks("new")["event"]).is_some());
        let replies = bus.overdue_approvals();
        assert_eq!(replies.len(), 1);
        assert_eq!(replies[0].1["id"], "waiting");
        assert!(bus.overdue_approvals().is_empty());
        // The mode of the last checkpoint counts, not an earlier one
        let mut s = bus.memory.lock().unwrap();
        s.checkpoint(json!({"tabs":[{"id":"a","permissionMode":"ask"}]}), true)
            .unwrap();
        s.push("omp-event", asks("later"));
        drop(s);
        assert!(bus.unattended_approval("a", &asks("new")["event"]).is_none());
        assert!(bus.overdue_approvals().is_empty());
    }
    #[tokio::test]
    async fn a_running_session_gets_its_new_agents() {
        let id = format!("test_agents_{}", std::process::id());
        let agent = |content: &str| json!([{"name":"Coder","content":content}]);
        let old: Vec<SessionAgent> = serde_json::from_value(agent("old")).unwrap();
        let args = session_files::write(&id, Path::new("."), None, None, &old, None).unwrap();
        let file = Path::new(&args[1]).join("agents/Coder.md");
        let request = json!({"op":"updateAgents","instanceId":id,"agents":agent("new")});
        let host = Host::default();
        host.handle(serde_json::from_value(request).unwrap()).await.unwrap();
        assert_eq!(fs::read_to_string(file).unwrap(), "new");
        session_files::remove(&id);
    }
    #[test]
    fn acknowledged_pages_do_not_evict_live_events() {
        let mut s = Memory::default();
        s.push("omp-event", asks("pending"));
        let initial = s.bytes;
        for _ in 0..24 {
            s.push("omp-event", json!({"instanceId":"a","event":{
                "type":"response","command":"get_messages_page","data":"x".repeat(800_000)
            }}));
            assert_eq!(s.read(s.seq - 1)["gap"], false);
            s.read(s.seq);
            assert_eq!(s.bytes, initial);
            assert_eq!(s.events.len(), 1);
        }
    }
    #[test]
    fn a_gap_only_invalidates_the_chat_that_lost_events() {
        let mut s = Memory::default();
        s.push("omp-event", json!({"instanceId":"a","event":{"type":"message_update"}}));
        s.push("omp-event", json!({"instanceId":"b","event":{"type":"agent_end","data":"x".repeat(JOURNAL)}}));
        assert_eq!(s.read(0)["affected"], json!(["a"]));
        assert_eq!(s.read(s.seq)["affected"], json!([]));
    }
    #[test]
    fn a_checkpoint_keeps_what_came_after_it() {
        let mut s = Memory { attached: true, ..Default::default() };
        for id in ["one", "two", "three"] {
            s.push("omp-event", asks(id));
        }
        let ids = |v: &Value| -> Vec<u64> {
            v["events"].as_array().unwrap().iter().map(|e| e[0].as_u64().unwrap()).collect()
        };
        let tab = json!({"id":"a","title":"First"});
        s.checkpoint(json!({"cursor":1,"tabs":[tab, {"id":"b"}]}), true).unwrap();
        // Read, but not in the saved state yet
        assert_eq!(ids(&s.read(3)), [0; 0]);
        assert_eq!(ids(&s.read(1)), [2, 3]);
        // Answered, so a window that starts over must not ask again
        s.answered("b", &json!({"type":"extension_ui_response","id":"two"}));
        assert_eq!(ids(&s.read(1)), [2, 3]);
        s.answered("a", &json!({"type":"extension_ui_response","id":"two"}));
        assert_eq!(ids(&s.read(1)), [3]);

        s.checkpoint(json!({"cursor":3,"tabs":["a"]}), false).unwrap();
        assert_eq!(s.snapshot, json!({"cursor":3,"tabs":[tab]}));
        assert!(s.events.is_empty() && s.bytes == 0 && !s.busy);
        assert!(s.checkpoint(json!({"cursor":4,"tabs":["b"]}), true).is_err());
        assert_eq!(s.snapshot["cursor"], 3);
        // Once the window has left, a late one does not replace what it left
        s.attached = false;
        s.checkpoint(json!({"cursor":9,"tabs":[]}), false).unwrap();
        assert_eq!(s.snapshot["cursor"], 3);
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
