//! The pages of the browser pane. Each is a webview of its own on top of the app's, with its
//! own storage and without any way to reach the app's commands.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::VecDeque;

/// Where a page is drawn, in physical pixels of the window.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

/// What a page wrote to its console and which requests it made.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Logs {
    pub console: VecDeque<Value>,
    pub network: VecDeque<Value>,
}

const KEPT: usize = 300;
const LONGEST: usize = 2000;

fn keep(list: &mut VecDeque<Value>, entry: Value) {
    if list.len() == KEPT {
        list.pop_front();
    }
    list.push_back(entry);
}

fn short(text: &str) -> String {
    match text.char_indices().nth(LONGEST) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text.to_string(),
    }
}

/// A console argument as the console would print it.
fn argument(arg: &Value) -> String {
    if let Some(value) = arg.get("value") {
        return value
            .as_str()
            .map_or_else(|| value.to_string(), str::to_string);
    }
    let described = arg
        .get("unserializableValue")
        .or_else(|| arg.get("description"));
    let name = described
        .or_else(|| arg.get("type"))
        .and_then(Value::as_str)
        .unwrap_or_default();
    let fields = arg.pointer("/preview/properties").and_then(Value::as_array);
    match fields {
        Some(fields) if !fields.is_empty() => {
            let fields: Vec<String> = fields
                .iter()
                .map(|f| {
                    let part = |key: &str| f.get(key).and_then(Value::as_str).unwrap_or_default();
                    format!("{}: {}", part("name"), part("value"))
                })
                .collect();
            format!("{name} {{{}}}", fields.join(", "))
        }
        _ => name.to_string(),
    }
}

/// Where development servers mostly listen.
const SERVER_PORTS: [u16; 24] = [
    1234, 3000, 3001, 3002, 3003, 3333, 4000, 4173, 4200, 4321, 5000, 5173, 5174, 5175, 5500, 6006,
    7860, 8000, 8080, 8081, 8501, 8787, 8888, 9000,
];

/// Whether the server at this port of this computer answers with a web page.
fn serves_pages(port: u16) -> bool {
    use std::io::{Read, Write};
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
    use std::time::Duration;

    let homes: [IpAddr; 2] = [Ipv4Addr::LOCALHOST.into(), Ipv6Addr::LOCALHOST.into()];
    let connected = homes.into_iter().find_map(|ip| {
        TcpStream::connect_timeout(&SocketAddr::new(ip, port), Duration::from_millis(250)).ok()
    });
    let Some(mut stream) = connected else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(1500)));
    let ask = format!("GET / HTTP/1.1\r\nHost: localhost:{port}\r\nAccept: text/html\r\nConnection: close\r\n\r\n");
    if stream.write_all(ask.as_bytes()).is_err() {
        return false;
    }
    let mut head = Vec::new();
    let mut part = [0; 1024];
    while head.len() < 8192 && !head.windows(4).any(|w| w == b"\r\n\r\n") {
        match stream.read(&mut part) {
            Ok(count) if count > 0 => head.extend_from_slice(&part[..count]),
            _ => break,
        }
    }
    is_web_page(&String::from_utf8_lossy(&head))
}

/// Whether this head of an answer is that of a page, or leads on to one.
fn is_web_page(answer: &str) -> bool {
    let head = answer.split("\r\n\r\n").next().unwrap_or_default();
    let mut lines = head.lines();
    let status = lines
        .next()
        .filter(|line| line.starts_with("HTTP/"))
        .and_then(|line| line.split(' ').nth(1))
        .unwrap_or_default();
    status.starts_with('3')
        || lines.any(|line| {
            let line = line.to_ascii_lowercase();
            line.starts_with("content-type:") && line.contains("text/html")
        })
}

/// Addresses of the web servers that run on this computer.
pub fn local_servers() -> Vec<String> {
    let asked: Vec<_> = SERVER_PORTS
        .into_iter()
        .map(|port| (port, std::thread::spawn(move || serves_pages(port))))
        .collect();
    asked
        .into_iter()
        .filter_map(|(port, asked)| asked.join().unwrap_or(false).then_some(port))
        .map(|port| format!("http://localhost:{port}"))
        .collect()
}

impl Logs {
    /// Notes an event of the DevTools protocol, if it is one to keep.
    pub fn record(&mut self, method: &str, params: &Value) {
        let text = |path: &str| {
            params
                .pointer(path)
                .and_then(Value::as_str)
                .unwrap_or_default()
        };
        match method {
            "Runtime.consoleAPICalled" => {
                let args = params.get("args").and_then(Value::as_array);
                let line: Vec<String> = args.into_iter().flatten().map(argument).collect();
                let at = params.pointer("/stackTrace/callFrames/0");
                keep(
                    &mut self.console,
                    json!({
                        "level": text("/type"),
                        "text": short(&line.join(" ")),
                        "url": at.and_then(|f| f.get("url")),
                        "line": at.and_then(|f| f.get("lineNumber")).and_then(Value::as_i64).map(|n| n + 1),
                    }),
                );
            }
            "Runtime.exceptionThrown" => {
                let thrown = text("/exceptionDetails/exception/description");
                let line = if thrown.is_empty() {
                    text("/exceptionDetails/text")
                } else {
                    thrown
                };
                keep(
                    &mut self.console,
                    json!({ "level": "error", "text": short(line), "url": text("/exceptionDetails/url") }),
                );
            }
            "Log.entryAdded" => keep(
                &mut self.console,
                json!({ "level": text("/entry/level"), "text": short(text("/entry/text")), "url": text("/entry/url") }),
            ),
            "Network.requestWillBeSent" => {
                let id = text("/requestId");
                // A redirect goes on under the same id
                if let Some(status) = params.pointer("/redirectResponse/status") {
                    self.finish(id, "status", status.clone());
                }
                keep(
                    &mut self.network,
                    json!({
                        "id": id,
                        "method": text("/request/method"),
                        "url": short(text("/request/url")),
                        "type": text("/type"),
                    }),
                );
            }
            "Network.responseReceived" => {
                let status = params
                    .pointer("/response/status")
                    .cloned()
                    .unwrap_or_default();
                self.finish(text("/requestId"), "status", status);
            }
            "Network.loadingFailed" => {
                let why = text("/errorText").to_string();
                self.finish(text("/requestId"), "error", why.into());
            }
            _ => {}
        }
    }

    fn finish(&mut self, id: &str, key: &str, value: Value) {
        if let Some(entry) = self.network.iter_mut().rev().find(|e| e["id"] == id) {
            entry[key] = value;
        }
    }
}

/// Whether a page may be sent to this address. Anything else belongs to the browser itself,
/// runs code in the page that is open, or starts another program.
fn is_page_address(url: &str) -> bool {
    let scheme = url
        .split(':')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    matches!(scheme.as_str(), "http" | "https" | "file") || url == "about:blank"
}

#[cfg(windows)]
#[path = "browser_windows.rs"]
mod engine;

#[cfg(target_os = "macos")]
#[path = "browser_mac.rs"]
mod engine;

#[cfg(any(target_os = "macos", test))]
#[path = "browser_script.rs"]
mod script;

#[cfg(not(any(windows, target_os = "macos")))]
mod engine {
    use super::{Bounds, Logs};
    use serde_json::Value;
    use tauri::AppHandle;

    const MISSING: &str = "The browser is only available on Windows and macOS so far.";

    pub async fn open(
        _: AppHandle,
        _: String,
        _: String,
        _: Option<Bounds>,
        _: bool,
        _: bool,
    ) -> Result<(), String> {
        Err(MISSING.into())
    }
    pub async fn close(_: AppHandle, _: String) -> Result<(), String> {
        Ok(())
    }
    pub async fn place(
        _: AppHandle,
        _: String,
        _: Option<Bounds>,
        _: bool,
    ) -> Result<(), String> {
        Err(MISSING.into())
    }
    pub async fn zoom(_: AppHandle, _: String, _: f64) -> Result<(), String> {
        Err(MISSING.into())
    }
    pub async fn go(_: AppHandle, _: String, _: String) -> Result<(), String> {
        Err(MISSING.into())
    }
    pub async fn step(_: AppHandle, _: String, _: String) -> Result<(), String> {
        Err(MISSING.into())
    }
    pub async fn agent(_: AppHandle, _: String, _: bool) -> Result<(), String> {
        Err(MISSING.into())
    }
    pub async fn cdp(_: AppHandle, _: String, _: String, _: Value) -> Result<Value, String> {
        Err(MISSING.into())
    }
    pub async fn logs(_: AppHandle, _: String) -> Result<Logs, String> {
        Err(MISSING.into())
    }
    pub async fn clear(_: AppHandle) -> Result<(), String> {
        Ok(())
    }
    pub fn close_all() {}

    pub fn window_moved() {}
}

pub use engine::*;

/// Whether this system has an engine to open pages in.
pub const SUPPORTED: bool = cfg!(any(windows, target_os = "macos"));

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_pages_can_be_opened() {
        for url in [
            "http://localhost:3000",
            "HTTPS://a.example/x",
            "file:///C:/site/index.html",
            "about:blank",
        ] {
            assert!(is_page_address(url), "{url}");
        }
        for url in [
            "javascript:alert(1)",
            "data:text/html,x",
            "edge://settings",
            "about:flags",
            "ms-settings:",
            "",
        ] {
            assert!(!is_page_address(url), "{url}");
        }
    }

    #[test]
    fn console_lines_read_like_the_console() {
        let mut logs = Logs::default();
        logs.record(
            "Runtime.consoleAPICalled",
            &json!({ "type": "log", "args": [
                { "type": "string", "value": "count" },
                { "type": "number", "value": 3 },
                { "type": "object", "description": "Object", "preview": { "properties": [{ "name": "a", "value": "1" }] } },
                { "type": "undefined" },
            ], "stackTrace": { "callFrames": [{ "url": "http://x/app.js", "lineNumber": 4 }] } }),
        );
        assert_eq!(logs.console[0]["text"], "count 3 Object {a: 1} undefined");
        assert_eq!(logs.console[0]["line"], 5);
        logs.record(
            "Runtime.exceptionThrown",
            &json!({ "exceptionDetails": { "text": "Uncaught", "exception": { "description": "Error: no\n at x" } } }),
        );
        assert_eq!(logs.console[1]["text"], "Error: no\n at x");
    }

    #[test]
    fn requests_get_their_outcome() {
        let mut logs = Logs::default();
        let sent = |id: &str, url: &str| json!({ "requestId": id, "type": "Fetch", "request": { "method": "GET", "url": url } });
        logs.record("Network.requestWillBeSent", &sent("1", "http://x/a"));
        logs.record("Network.requestWillBeSent", &sent("2", "http://x/b"));
        let mut moved = sent("1", "http://x/c");
        moved["redirectResponse"] = json!({ "status": 302 });
        logs.record("Network.requestWillBeSent", &moved);
        logs.record(
            "Network.responseReceived",
            &json!({ "requestId": "1", "response": { "status": 200 } }),
        );
        logs.record(
            "Network.loadingFailed",
            &json!({ "requestId": "2", "errorText": "net::ERR_FAILED" }),
        );
        let outcome: Vec<_> = logs
            .network
            .iter()
            .map(|e| (e["status"].clone(), e["error"].clone()))
            .collect();
        assert_eq!(
            outcome,
            vec![
                (json!(302), Value::Null),
                (Value::Null, json!("net::ERR_FAILED")),
                (json!(200), Value::Null),
            ]
        );
    }

    #[test]
    fn logs_stay_small() {
        let mut logs = Logs::default();
        for n in 0..KEPT + 5 {
            logs.record("Log.entryAdded", &json!({ "entry": { "level": "error", "text": format!("{n}{}", "é".repeat(LONGEST)) } }));
        }
        assert_eq!(logs.console.len(), KEPT);
        assert!(logs.console[0]["text"].as_str().unwrap().starts_with('5'));
        assert_eq!(
            logs.console[0]["text"].as_str().unwrap().chars().count(),
            LONGEST + 1
        );
    }

    #[test]
    fn tells_web_pages_from_other_servers() {
        assert!(is_web_page(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>"
        ));
        assert!(is_web_page(
            "HTTP/1.1 302 Found\r\nLocation: /login\r\n\r\n"
        ));
        assert!(!is_web_page(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\ncontent-type: text/html"
        ));
        assert!(!is_web_page("SSH-2.0-OpenSSH_9.5\r\n"));
        assert!(!is_web_page(""));
    }

    #[test]
    fn finds_a_server_only_where_one_answers() {
        use std::io::{Read, Write};
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        let answering = std::thread::spawn(move || {
            let (mut stream, _) = server.accept().unwrap();
            let _ = stream.read(&mut [0; 1024]);
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\ncontent-type: text/html\r\n\r\nhi");
        });
        assert!(serves_pages(port));
        answering.join().unwrap();
        assert!(!serves_pages(port));
    }
}
