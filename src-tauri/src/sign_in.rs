//! A sign-in to a provider. The engine runs it and prints what to open and what it wants to know.
//! It leaves opening pages to Sangi, which asks where.

use crate::providers::{Setup, NOT_OFFERED};
use crate::terminal::Utf8Stream;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};

/// Some providers change what a kind of link opens for the time of a sign-in. The engine puts that
/// back when it is asked to end.
const TIME_TO_LEAVE: Duration = Duration::from_secs(3);
/// One that only waits for the browser does not notice, and has nothing to put back.
const SHORT: Duration = Duration::from_millis(300);

#[derive(Default, Clone)]
pub struct SignIns {
    running: Arc<Mutex<HashMap<String, UnboundedSender<String>>>>,
    /// One at a time: they wait for the browser at the same address.
    turn: Arc<tokio::sync::Mutex<()>>,
}

impl SignIns {
    fn running(&self) -> std::sync::MutexGuard<'_, HashMap<String, UnboundedSender<String>>> {
        self.running.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn start(&self, app: AppHandle, id: String, provider: &str, setup: &Setup) -> Result<(), String> {
        let provider = provider.trim();
        if provider.is_empty() || provider.starts_with('-') || provider == NOT_OFFERED {
            return Err("This provider cannot be signed in to from here.".to_string());
        }
        // Unlike `login` this one opens no browser by itself
        let command = setup.command(&["auth-broker", "login", provider])?;
        let (answers, asked) = unbounded_channel();
        let tell = {
            let id = id.clone();
            move |what: Value| {
                let _ = app.emit_to("main", "sign-in", json!({ "id": id, "event": what }));
            }
        };
        {
            // One that is still there has lost its window
            let mut running = self.running();
            running.clear();
            running.insert(id.clone(), answers);
        }
        let all = self.clone();
        tauri::async_runtime::spawn(async move {
            let _turn = all.turn.lock().await;
            if !all.running().contains_key(&id) {
                return;
            }
            match run(command, asked, tell.clone()) {
                Ok(run) => run.await,
                Err(why) => {
                    tell(json!({ "kind": "error", "text": format!("error: {why}") }));
                    tell(json!({ "kind": "end", "code": null }));
                }
            }
            all.running().remove(&id);
        });
        Ok(())
    }

    /// When Sangi quits.
    pub async fn stop_all(&self) {
        self.running().clear();
        self.ended().await;
    }

    pub fn answer(&self, id: &str, text: &str) -> Result<(), String> {
        // One line is one answer
        let line: String = text.chars().filter(|c| !c.is_control()).collect();
        let running = self.running();
        let to = running.get(id).ok_or("This sign-in has ended.")?;
        to.send(line).map_err(|_| "This sign-in has ended.".to_string())
    }

    /// Without anyone left to answer it, the sign-in ends.
    pub async fn stop(&self, id: &str) {
        if self.running().remove(id).is_some() {
            self.ended().await;
        }
    }

    async fn ended(&self) {
        let _ = tokio::time::timeout(TIME_TO_LEAVE + Duration::from_secs(1), self.turn.lock()).await;
    }
}

/// Starts it, and gives what goes on with it: `tell` gets its text as it comes, then how it ended.
fn run(
    mut command: Command,
    mut answers: UnboundedReceiver<String>,
    tell: impl Fn(Value) + Clone + Send + Sync + 'static,
) -> Result<impl std::future::Future<Output = ()> + Send + 'static, String> {
    command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let mut child = command
        .spawn()
        .map_err(|e| format!("Sangi's engine could not start: {e}"))?;
    let (Some(mut input), Some(out), Some(err)) = (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        return Err("Sangi's engine could not start.".to_string());
    };
    let has_asked = Arc::new(AtomicBool::new(false));
    let says = tokio::spawn(read(out, tell.clone(), "text", has_asked.clone()));
    let fails = tokio::spawn(read(err, tell.clone(), "error", Arc::default()));
    Ok(async move {
        let status = loop {
            tokio::select! {
                status = child.wait() => break status.ok(),
                answer = answers.recv() => {
                    let Some(answer) = answer else {
                        drop(input);
                        let patience = if has_asked.load(Ordering::Relaxed) { TIME_TO_LEAVE } else { SHORT };
                        match tokio::time::timeout(patience, child.wait()).await {
                            Ok(status) => break status.ok(),
                            Err(_) => {
                                let _ = child.kill().await;
                                break None;
                            }
                        }
                    };
                    let _ = input.write_all(format!("{answer}\n").as_bytes()).await;
                    let _ = input.flush().await;
                }
            }
        };
        // Something it started may still hold on to its output
        for reader in [says, fails] {
            let _ = tokio::time::timeout(Duration::from_secs(1), reader).await;
        }
        tell(json!({ "kind": "end", "code": status.and_then(|s| s.code()) }));
    })
}

/// Notes in `asked` that the cursor stayed behind a question.
async fn read(mut from: impl AsyncRead + Unpin, tell: impl Fn(Value), kind: &str, asked: Arc<AtomicBool>) {
    let mut stream = Utf8Stream::default();
    let mut part = [0; 4096];
    while let Ok(count @ 1..) = from.read(&mut part).await {
        let text = stream.push(&part[..count]);
        if text.ends_with(": ") {
            asked.store(true, Ordering::Relaxed);
        }
        tell(json!({ "kind": kind, "text": text }));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Runs a small shell script in place of the engine.
    fn script(windows: &str, unix: &str) -> Command {
        if cfg!(windows) {
            let mut command = Command::new("powershell");
            command.args(["-NoProfile", "-Command", windows]);
            command
        } else {
            let mut command = Command::new("sh");
            command.args(["-c", unix]);
            command
        }
    }

    fn start(command: Command) -> (UnboundedSender<String>, UnboundedReceiver<Value>, tokio::task::JoinHandle<()>) {
        let (answers, asked) = unbounded_channel();
        let (told, hears) = unbounded_channel();
        let going = run(command, asked, move |what| drop(told.send(what))).unwrap();
        (answers, hears, tokio::spawn(going))
    }

    async fn until(hears: &mut UnboundedReceiver<Value>, kind: &str, what: &str) -> Value {
        let mut all = String::new();
        loop {
            let next = tokio::time::timeout(Duration::from_secs(20), hears.recv()).await;
            let next = next.expect("nothing more came").expect("it ended");
            if next["kind"] == kind {
                all.push_str(next["text"].as_str().unwrap_or_default());
                if kind == "end" || all.contains(what) {
                    return next;
                }
            }
        }
    }

    #[tokio::test]
    async fn asks_answers_and_says_how_it_ended() {
        let (answers, mut hears, going) = start(script(
            "[Console]::Write('Your code: '); $a=[Console]::ReadLine(); [Console]::WriteLine(\"got $a\"); [Console]::Error.WriteLine('bad'); exit 3",
            "printf 'Your code: '; read a; echo \"got $a\"; echo bad >&2; exit 3",
        ));
        until(&mut hears, "text", "Your code: ").await;
        answers.send("12 34".to_string()).unwrap();
        until(&mut hears, "text", "got 12 34").await;
        assert_eq!(until(&mut hears, "end", "").await["code"], 3);
        going.await.unwrap();
    }

    #[tokio::test]
    async fn ends_when_nobody_is_left_to_answer() {
        let (answers, mut hears, going) = start(script(
            "[Console]::Write('Your code: '); if ($null -eq [Console]::ReadLine()) { exit 7 }",
            "printf 'Your code: '; read a || exit 7",
        ));
        until(&mut hears, "text", "Your code: ").await;
        drop(answers);
        assert_eq!(until(&mut hears, "end", "").await["code"], 7);
        going.await.unwrap();
    }
}
