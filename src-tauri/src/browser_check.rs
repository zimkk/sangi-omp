//! What `tests/mac_browser.rs` does with the browser of the Mac app. In no build that is released.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use serde_json::{json, Value};
use tauri::{AppHandle, Listener, WebviewUrl, WebviewWindowBuilder};

use crate::browser::{self, Bounds};

const FIRST: &str = r#"<!doctype html><title>First</title><h1>Shop</h1>
<button onclick="document.title='Clicked '+event.isTrusted">Buy</button>
<form onsubmit="event.preventDefault();window.sent=(window.sent||0)+1;document.title='Sent '+this.q.value"><input name="q" aria-label="Search"></form>
<a href="/second">Second page</a>
<script>document.cookie='seen=yes';console.log('hello from the page');fetch('/data')</script>"#;

fn serve(mut stream: TcpStream) {
    let mut buffer = [0; 4096];
    let read = stream.read(&mut buffer).unwrap_or(0);
    let asked = String::from_utf8_lossy(&buffer[..read]).to_string();
    let path = asked.split(' ').nth(1).unwrap_or("/");
    let (kind, more, body) = match path {
        "/" => ("text/html", "", FIRST.to_string()),
        "/second" => ("text/html", "", format!("<title>Second</title><p>{}", asked.contains("seen=yes"))),
        "/slow" => {
            std::thread::sleep(Duration::from_secs(2));
            ("text/html", "", "<title>Slow</title>".to_string())
        }
        "/data" => ("application/json", "", r#"{"answer":42}"#.to_string()),
        "/file" => (
            "application/octet-stream",
            "Content-Disposition: attachment; filename=\"sangi-browser-check.txt\"\r\n",
            "saved".to_string(),
        ),
        _ => ("text/html", "", "<title>Other</title>".to_string()),
    };
    let _ = write!(
        stream,
        "HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\n{more}Connection: close\r\n\r\n{body}",
        body.len()
    );
}

struct Check {
    app: AppHandle,
    events: Arc<Mutex<Vec<Value>>>,
}

const PAGE: &str = "page";
type Step = Result<(), String>;

fn expect(is: bool, what: impl Into<String>) -> Step {
    is.then_some(()).ok_or_else(|| what.into())
}

impl Check {
    async fn cdp(&self, method: &str, params: Value) -> Result<Value, String> {
        browser::cdp(self.app.clone(), PAGE.into(), method.into(), params).await
    }

    async fn value(&self, code: &str) -> Result<Value, String> {
        let answer = self.cdp("Runtime.evaluate", json!({ "expression": code })).await?;
        match answer.get("exceptionDetails") {
            Some(why) => Err(format!("{code}: {why}")),
            None => Ok(answer["result"]["value"].clone()),
        }
    }

    /// Waits for an event of a page that has not been waited for yet.
    async fn event(&self, what: &str, is: impl Fn(&Value) -> bool) -> Result<Value, String> {
        let end = Instant::now() + Duration::from_secs(15);
        loop {
            {
                let mut events = self.events.lock().unwrap();
                if let Some(at) = events.iter().position(&is) {
                    return Ok(events.drain(..=at).next_back().unwrap_or_default());
                }
                if Instant::now() > end {
                    return Err(format!("{what} never came. There were: {}", Value::from(events.clone())));
                }
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    async fn loaded(&self) -> Result<Value, String> {
        self.event("loaded", |e| e["kind"] == "loaded").await.map(|e| e["data"].clone())
    }

    async fn until(&self, code: &str) -> Step {
        let end = Instant::now() + Duration::from_secs(8);
        while self.value(code).await? != true {
            if Instant::now() > end {
                return Err(format!("never: {code}, the title is {}", self.value("document.title").await?));
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        Ok(())
    }

    /// The element with this role and name, as the agent finds it.
    async fn find(&self, role: &str, name: &str) -> Result<Value, String> {
        let tree = self.cdp("Accessibility.getFullAXTree", json!({})).await?;
        tree["nodes"]
            .as_array()
            .and_then(|all| all.iter().find(|n| n["role"]["value"] == role && n["name"]["value"] == name))
            .map(|n| n["backendDOMNodeId"].clone())
            .ok_or_else(|| format!("no {role} {name} in {tree}"))
    }

    async fn click(&self, node: Value) -> Step {
        let answer = self.cdp("DOM.getContentQuads", json!({ "backendNodeId": node })).await?;
        let quad = &answer["quads"][0];
        let at = |a: usize, b: usize| (quad[a].as_f64().unwrap_or(0.0) + quad[b].as_f64().unwrap_or(0.0)) / 2.0;
        let (x, y) = (at(0, 4), at(1, 5));
        for kind in ["mouseMoved", "mousePressed", "mouseReleased"] {
            let event = json!({ "type": kind, "x": x, "y": y, "button": "left", "clickCount": 1 });
            self.cdp("Input.dispatchMouseEvent", event).await?;
        }
        Ok(())
    }

    async fn all(&self, site: &str) -> u32 {
        let mut failed = 0;
        let mut note = |name: &str, result: Step| match result {
            Ok(()) => println!("ok      {name}"),
            Err(why) => {
                failed += 1;
                println!("FAILED  {name}: {why}");
            }
        };
        note("opens a page", self.opens(site).await);
        note("reads it and runs scripts in it", self.reads().await);
        note("clicks and types", self.clicks().await);
        note("keeps the console and the requests", self.keeps_logs().await);
        note("answers a dialog", self.answers().await);
        note("takes a picture", self.pictures().await);
        note("goes on and back, with its cookies", self.moves(site).await);
        note("has the address of what it shows", self.stays(site).await);
        note("says when nothing answers", self.fails(site).await);
        note("saves files for the user only", self.saves(site).await);
        note("changes size and zoom", self.sizes().await);
        note("clears and closes", self.closes().await);
        failed
    }

    async fn opens(&self, site: &str) -> Step {
        let bounds = Bounds { x: 40, y: 40, width: 800, height: 600 };
        browser::open(self.app.clone(), PAGE.into(), site.into(), Some(bounds), false, false).await?;
        let loaded = self.loaded().await?;
        expect(loaded["ok"] == true, format!("it said {loaded}"))?;
        expect(self.value("document.title").await? == "First", "another title")
    }

    async fn reads(&self) -> Step {
        self.find("button", "Buy").await?;
        expect(self.value("1 + 1").await? == 2, "1 + 1 is not 2")?;
        expect(self.value("await fetch('/data').then((r) => r.json()).then((d) => d.answer)").await? == 42, "no 42")?;
        expect(self.value("nothing.here").await.is_err(), "an error went unnoticed")
    }

    async fn clicks(&self) -> Step {
        self.click(self.find("button", "Buy").await?).await?;
        self.until("document.title.startsWith('Clicked')").await?;
        let field = self.find("textbox", "Search").await.or(self.find("searchbox", "Search").await)?;
        self.cdp("DOM.focus", json!({ "backendNodeId": field })).await?;
        self.cdp("Input.insertText", json!({ "text": "café" })).await?;
        self.until("document.querySelector('input').value === 'café'").await?;
        for kind in ["keyDown", "keyUp"] {
            let event = json!({ "type": kind, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, "text": "\r" });
            self.cdp("Input.dispatchKeyEvent", event).await?;
        }
        self.until("document.title === 'Sent café'").await?;
        expect(self.value("window.sent").await? == 1, "one Enter sent it more than once")
    }

    async fn keeps_logs(&self) -> Step {
        let logs = browser::logs(self.app.clone(), PAGE.into()).await?;
        let (console, network) = (json!(logs.console).to_string(), json!(logs.network).to_string());
        expect(console.contains("hello from the page"), format!("console: {console}"))?;
        expect(network.contains("/data"), format!("network: {network}"))
    }

    async fn answers(&self) -> Step {
        self.value("setTimeout(() => { document.title = 'Said ' + confirm('Sure?') }, 50); 1").await?;
        let asked = self.event("a dialog", |e| e["data"]["method"] == "Page.javascriptDialogOpening").await?;
        expect(asked["data"]["params"]["message"] == "Sure?", format!("it asked {asked}"))?;
        self.cdp("Page.handleJavaScriptDialog", json!({ "accept": true })).await?;
        self.until("document.title === 'Said true'").await
    }

    async fn pictures(&self) -> Step {
        let answer = self.cdp("Page.captureScreenshot", json!({ "format": "png" })).await?;
        let picture = base64::engine::general_purpose::STANDARD
            .decode(answer["data"].as_str().unwrap_or_default())
            .map_err(|err| err.to_string())?;
        expect(picture.starts_with(b"\x89PNG") && picture.len() > 2000, format!("{} bytes", picture.len()))
    }

    async fn moves(&self, site: &str) -> Step {
        self.events.lock().unwrap().clear();
        self.click(self.find("link", "Second page").await?).await?;
        self.loaded().await?;
        self.until("document.title === 'Second' && document.body.innerText.includes('true')").await?;
        browser::step(self.app.clone(), PAGE.into(), "back".into()).await?;
        self.until(&format!("location.href === '{site}/' && !!document.querySelector('h1')")).await
    }

    async fn address(&self) -> Result<String, String> {
        let history = self.cdp("Page.getNavigationHistory", json!({})).await?;
        Ok(history["entries"][0]["url"].as_str().unwrap_or_default().to_string())
    }

    async fn stays(&self, site: &str) -> Step {
        let (first, slow) = (format!("{site}/"), format!("{site}/slow"));
        for stop in [true, false] {
            self.events.lock().unwrap().clear();
            browser::go(self.app.clone(), PAGE.into(), slow.clone()).await?;
            tokio::time::sleep(Duration::from_millis(700)).await;
            expect(self.address().await? == first, "it has the address of a page that is still to come")?;
            if stop {
                browser::step(self.app.clone(), PAGE.into(), "stop".into()).await?;
            }
            self.loaded().await?;
            let now = if stop { &first } else { &slow };
            expect(self.address().await? == *now, format!("it is not at {now}"))?;
        }
        Ok(())
    }

    async fn fails(&self, site: &str) -> Step {
        let free = TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map_err(|e| e.to_string())?;
        self.events.lock().unwrap().clear();
        browser::go(self.app.clone(), PAGE.into(), format!("http://{free}/")).await?;
        let loaded = self.event("a failure", |e| e["kind"] == "loaded" && e["data"]["ok"] == false).await?;
        expect(loaded["data"]["status"].as_i64().is_some_and(|s| s > 0 && s != 14), format!("it said {loaded}"))?;
        self.events.lock().unwrap().clear();
        browser::go(self.app.clone(), PAGE.into(), site.into()).await?;
        self.event("the page after it", |e| e["kind"] == "loaded" && e["data"]["ok"] == true).await.map(drop)
    }

    async fn saves(&self, site: &str) -> Step {
        let file = format!("{site}/file");
        browser::agent(self.app.clone(), PAGE.into(), true).await?;
        browser::go(self.app.clone(), PAGE.into(), file.clone()).await?;
        self.event("a refusal", |e| e["kind"] == "download-refused").await?;
        browser::agent(self.app.clone(), PAGE.into(), false).await?;
        browser::go(self.app.clone(), PAGE.into(), file).await?;
        let saved = self.event("a saved file", |e| e["kind"] == "downloaded").await?;
        let path = saved["data"].as_str().unwrap_or_default().to_string();
        let written = std::fs::read_to_string(&path).map_err(|err| format!("{path}: {err}"))?;
        let _ = std::fs::remove_file(&path);
        expect(written == "saved", format!("it holds {written}"))?;
        expect(path.contains("sangi-browser-check"), path)
    }

    async fn sizes(&self) -> Step {
        let bounds = Bounds { x: 0, y: 0, width: 600, height: 400 };
        let before = self.value("innerWidth").await?;
        browser::place(self.app.clone(), PAGE.into(), Some(bounds), false).await?;
        self.until(&format!("innerWidth < {before}")).await?;
        let narrow = self.value("innerWidth").await?;
        browser::zoom(self.app.clone(), PAGE.into(), 2.0).await?;
        self.until(&format!("innerWidth < {narrow} * 0.6")).await?;
        browser::zoom(self.app.clone(), PAGE.into(), 1.0).await?;
        browser::place(self.app.clone(), PAGE.into(), None, true).await?;
        expect(self.value("1 + 1").await? == 2, "it does not go on out of sight")?;
        let own = self.value("innerWidth").await?;
        let phone = json!({ "width": 390, "height": 844, "deviceScaleFactor": 0, "mobile": true, "scale": 1 });
        self.cdp("Emulation.setDeviceMetricsOverride", phone).await?;
        self.until("innerWidth === 390").await?;
        self.cdp("Emulation.clearDeviceMetricsOverride", json!({})).await?;
        self.until(&format!("innerWidth === {own}")).await
    }

    async fn closes(&self) -> Step {
        browser::clear(self.app.clone()).await?;
        expect(self.value("document.cookie").await? == "", "the cookie is still there")?;
        browser::close(self.app.clone(), PAGE.into()).await?;
        expect(self.value("1").await.is_err(), "it still answers")
    }
}

pub fn run() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("no port");
    let site = format!("http://{}", listener.local_addr().expect("no address"));
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            std::thread::spawn(|| serve(stream));
        }
    });
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(150));
        println!("FAILED  it hangs");
        std::process::exit(1);
    });
    let mut context = crate::context();
    context.config_mut().app.windows.clear();
    tauri::Builder::default()
        .setup(move |app| {
            let blank = WebviewUrl::External("about:blank".parse()?);
            WebviewWindowBuilder::new(app, "main", blank).inner_size(1000.0, 700.0).build()?;
            let events = Arc::new(Mutex::new(Vec::new()));
            let heard = events.clone();
            app.listen_any("browser-event", move |event| {
                heard.lock().unwrap().extend(serde_json::from_str::<Value>(event.payload()));
            });
            let check = Check { app: app.handle().clone(), events };
            tauri::async_runtime::spawn(async move {
                let failed = check.all(&site).await;
                println!("{failed} failed");
                std::process::exit(if failed == 0 { 0 } else { 1 });
            });
            Ok(())
        })
        .run(context)
        .expect("the app does not start");
}
