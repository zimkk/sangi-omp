//! Pages in WebKit, the engine of macOS. They live on the main thread, where the window is.
//!
//! WebKit has no DevTools protocol. A script in each page, in a world the page cannot see, answers
//! the part of it that the app uses; the rest is answered here.

use super::script::bodies;
use super::{is_page_address, Bounds, Logs};
use block2::{Block, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{AnyObject, Bool, ProtocolObject};
use objc2::{
    define_class, msg_send, sel, ClassType, DefinedClass, MainThreadMarker, MainThreadOnly, Message,
};
use objc2_app_kit::{
    NSAppearance, NSAppearanceCustomization, NSAppearanceNameAqua, NSAppearanceNameDarkAqua,
    NSAutoresizingMaskOptions, NSBitmapImageFileType, NSBitmapImageRep,
    NSBitmapImageRepPropertyKey, NSEvent, NSEventModifierFlags, NSImage, NSImageCompressionFactor,
    NSModalResponse, NSModalResponseOK, NSOpenPanel, NSView, NSWindow,
};
use objc2_foundation::{
    ns_string, NSArray, NSDate, NSDictionary, NSError, NSHTTPURLResponse, NSKeyValueChangeKey,
    NSKeyValueObservingOptions, NSNumber, NSObject, NSObjectNSKeyValueCoding,
    NSObjectNSKeyValueObserverRegistration, NSObjectProtocol, NSPoint, NSProcessInfo, NSRect,
    NSSize, NSString, NSURLRequest, NSURLResponse, NSURL, NSUUID,
};
use objc2_web_kit::*;
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, VecDeque};
use std::ffi::c_void;
use std::path::{Path, PathBuf};
use std::ptr::null_mut;
use std::rc::Rc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

/// Kept drawn but out of sight: a hidden page does not paint, so it has no screenshots.
const OUT_OF_SIGHT: f64 = -20_000.0;
const MAX_PAGES: usize = 40;
const ANSWER_WAIT: Duration = Duration::from_secs(30);
/// How much of the answers a page got is kept for its log.
const KEPT_BODIES: usize = 4_000_000;
/// The storage of these pages, apart from the app's own.
const STORE: [u8; 16] = *b"sangi-browser-01";

const PAGE_SCRIPT: &str = include_str!("browser_mac_page.js");
const LOGS_SCRIPT: &str = include_str!("browser_mac_logs.js");
const WATCHED: [&str; 5] = ["title", "URL", "loading", "canGoBack", "canGoForward"];

struct Page {
    id: String,
    view: Retained<PageView>,
    watcher: Retained<Watcher>,
    logs: RefCell<Logs>,
    bodies: RefCell<VecDeque<(String, String)>>,
    /// Whether an agent is at work in it, which may not download anything.
    agent: Cell<bool>,
    /// For signing in: it keeps nothing, and no agent can look into it.
    private: bool,
    /// The page that a sign-in began with. Those that it opens end with it.
    root: String,
    /// Where it is drawn, or its size while it is out of sight.
    bounds: Cell<Option<Bounds>>,
    size: Cell<(u32, u32)>,
    /// The size it had before it pretended to have another.
    own_size: Cell<Option<(u32, u32)>>,
    question: RefCell<Option<Question>>,
    /// The address of the document it shows. WebKit's own is that of the next one while it loads.
    url: RefCell<String>,
    wanted: RefCell<String>,
    /// The navigation it is in, and the one that only clears it after another has failed.
    current: RefCell<Option<Retained<WKNavigation>>>,
    clearing: RefCell<Option<Retained<WKNavigation>>>,
    failed: RefCell<Option<String>>,
    /// What the server answered for the document that is about to show.
    answered: RefCell<Option<(String, isize)>>,
    /// How much the user enlarges it, and how much smaller than its pretended size it is drawn.
    zoom: Cell<f64>,
    scale: Cell<f64>,
    /// Beside which its developer tools may dock.
    _dock: Retained<NSView>,
}

/// An alert, confirm or prompt. The page stands still until its block is called.
enum Question {
    Alert(RcBlock<dyn Fn()>),
    Confirm(RcBlock<dyn Fn(Bool)>),
    Prompt(RcBlock<dyn Fn(*mut NSString)>, String),
}

impl Question {
    fn answer(self, accept: bool, reply: Option<&str>) {
        match self {
            Question::Alert(done) => done.call(()),
            Question::Confirm(done) => done.call((Bool::new(accept),)),
            Question::Prompt(done, suggested) => {
                if accept {
                    let text = NSString::from_str(reply.unwrap_or(&suggested));
                    done.call((Retained::as_ptr(&text).cast_mut(),));
                } else {
                    done.call((null_mut(),));
                }
            }
        }
    }
}

thread_local! {
    static PAGES: RefCell<HashMap<String, Rc<Page>>> = RefCell::default();
    static STORAGE: RefCell<Option<Retained<WKWebsiteDataStore>>> = const { RefCell::new(None) };
    static POPUPS: Cell<u32> = const { Cell::new(0) };
    /// Downloads go on after their page is closed, and WebKit holds their watcher only weakly.
    static DOWNLOADS: RefCell<Vec<(Retained<WKDownload>, Retained<Watcher>, PathBuf)>> = RefCell::default();
}

fn text(err: impl std::fmt::Display) -> String {
    err.to_string()
}

async fn on_main<T: Send + 'static>(
    app: &AppHandle,
    work: impl FnOnce(MainThreadMarker) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(match MainThreadMarker::new() {
            Some(mtm) => work(mtm),
            None => Err("Not on the main thread.".to_string()),
        });
    })
    .map_err(text)?;
    rx.await.map_err(|_| "The app is closing.".to_string())?
}

fn page(id: &str) -> Result<Rc<Page>, String> {
    PAGES
        .with_borrow(|pages| pages.get(id).cloned())
        .ok_or_else(|| "This page is closed.".to_string())
}

fn send(app: &AppHandle, page: &str, kind: &str, data: Value) {
    let _ = app.emit_to(
        "main",
        "browser-event",
        json!({ "page": page, "kind": kind, "data": data }),
    );
}

impl Page {
    /// Tells the app where the page is. The address comes from the engine, never from the page.
    fn send_state(&self, app: &AppHandle) {
        let state = unsafe {
            json!({
                "url": *self.url.borrow(),
                "title": self.view.title().map(|t| t.to_string()).unwrap_or_default(),
                // After a failure the page before it is still the current one of the history
                "canGoBack": self.view.canGoBack() || (self.failed.borrow().is_some() && self.has_shown()),
                "canGoForward": self.view.canGoForward(),
            })
        };
        send(app, &self.id, "state", state);
    }

    fn has_shown(&self) -> bool {
        unsafe { self.view.backForwardList().currentItem() }.is_some()
    }

    /// Answers what the page asks, if it asks anything.
    fn answer(&self, app: &AppHandle, accept: bool, reply: Option<&str>) -> bool {
        let Some(question) = self.question.take() else {
            return false;
        };
        question.answer(accept, reply);
        let closed = json!({ "method": "Page.javascriptDialogClosed", "params": {} });
        send(app, &self.id, "cdp", closed);
        true
    }

    fn load(&self, url: &str) -> Result<(), String> {
        self.failed.replace(None);
        self.wanted.replace(url.to_string());
        let address = encoded(url)
            .and_then(|url| NSURL::URLWithString(&NSString::from_str(&url)))
            .ok_or_else(|| format!("The browser cannot open {url}"))?;
        unsafe {
            if address.isFileURL() {
                // What a file uses may be anywhere beside it
                let all = NSURL::fileURLWithPath(ns_string!("/"));
                self.view.loadFileURL_allowingReadAccessToURL(&address, &all);
            } else {
                self.view.loadRequest(&NSURLRequest::requestWithURL(&address));
            }
        }
        Ok(())
    }

    /// Draws it where it belongs. `height` stretches it for a picture of more than can be seen.
    fn lay_out(&self, height: Option<f64>) {
        let Some(parent) = (unsafe { self.view.superview() }) else {
            return;
        };
        let unit = self.view.window().map_or(1.0, |w| w.backingScaleFactor());
        let (width, own_height) = self.size.get();
        let (x, y) = match self.bounds.get() {
            Some(at) => (f64::from(at.x) / unit, f64::from(at.y) / unit),
            None => (OUT_OF_SIGHT, 0.0),
        };
        let size = NSSize::new(
            (f64::from(width) / unit).max(1.0),
            height.unwrap_or((f64::from(own_height) / unit).max(1.0)),
        );
        // Places are given from the top, and are counted from the bottom here
        let y = if parent.isFlipped() {
            y
        } else {
            parent.frame().size.height - y - size.height
        };
        self.view.setFrame(NSRect::new(NSPoint::new(x, y), size));
    }

    fn apply_zoom(&self) {
        unsafe { self.view.setPageZoom(self.zoom.get() * self.scale.get()) };
    }

    fn keep_body(&self, id: &str, body: &str) {
        let mut bodies = self.bodies.borrow_mut();
        bodies.push_back((id.to_string(), body.to_string()));
        while bodies.iter().map(|(_, b)| b.len()).sum::<usize>() > KEPT_BODIES {
            bodies.pop_front();
        }
    }

    fn is_current(&self, navigation: Option<&WKNavigation>) -> bool {
        same(self.current.borrow().as_deref(), navigation)
    }

    fn is_clearing(&self, navigation: Option<&WKNavigation>) -> bool {
        navigation.is_some() && same(self.clearing.borrow().as_deref(), navigation)
    }
}

impl Drop for Page {
    fn drop(&mut self) {
        // WebKit insists on an answer
        if let Some(question) = self.question.take() {
            question.answer(false, None);
        }
        unsafe {
            for key in WATCHED {
                self.view
                    .removeObserver_forKeyPath(&self.watcher, &NSString::from_str(key));
            }
            self.view.setNavigationDelegate(None);
            self.view.setUIDelegate(None);
            self.view.stopLoading();
            self.view.removeFromSuperview();
        }
    }
}

/// An address as macOS 13 takes it, where only the characters that addresses allow are left.
fn encoded(url: &str) -> Option<String> {
    let url = tauri::Url::parse(url).ok()?.to_string();
    // The place of a server may be in square brackets
    let path = url.find("://").and_then(|at| Some(at + 3 + url[at + 3..].find('/')?));
    let (server, rest) = url.split_at(path.unwrap_or(url.len()));
    let rest = rest.chars().map(|c| match c {
        '|' | '^' | '`' | '[' | ']' | '{' | '}' | '\\' | '"' | '<' | '>' => format!("%{:02X}", c as u32),
        _ => c.to_string(),
    });
    Some(server.to_string() + &rest.collect::<String>())
}

fn same<T>(a: Option<&T>, b: Option<&T>) -> bool {
    a.map(|n| n as *const T) == b.map(|n| n as *const T)
}

/// Why a page could not be shown, in the numbers that the app knows from WebView2.
fn status_of(error: &NSError) -> i32 {
    let domain = error.domain().to_string();
    if domain != "NSURLErrorDomain" {
        // Broken off for a download, or by the rules here
        return if domain == "WebKitErrorDomain" { 14 } else { 0 };
    }
    match error.code() {
        -999 => 14,
        -1201 | -1204 => 2,
        -1200 | -1202 | -1203 | -1205 | -1206 => 5,
        -1001 => 7,
        -1011 | -1017 => 8,
        -1004 => 9,
        -1005 => 10,
        -1009 => 11,
        -1003 | -1006 => 13,
        -1007 => 15,
        _ => 0,
    }
}

// ---- The view --------------------------------------------------------------------------------

struct Place {
    app: AppHandle,
    id: String,
}

define_class!(
    // SAFETY: WKWebView may be subclassed, and nothing here breaks what it promises.
    #[unsafe(super(WKWebView))]
    #[thread_kind = MainThreadOnly]
    #[name = "SangiPageView"]
    #[ivars = Place]
    struct PageView;

    unsafe impl NSObjectProtocol for PageView {}

    impl PageView {
        /// The app's own shortcuts go on working while the page has the keyboard.
        #[unsafe(method(performKeyEquivalent:))]
        fn perform_key_equivalent(&self, event: &NSEvent) -> Bool {
            // Every view of the window is asked, whoever has the keyboard
            if !self.has_keyboard() {
                return Bool::NO;
            }
            let flags = event.modifierFlags();
            let held = |flag: NSEventModifierFlags| flags.contains(flag);
            let plain = held(NSEventModifierFlags::Command)
                && !held(NSEventModifierFlags::Control)
                && !held(NSEventModifierFlags::Option);
            let key = event
                .charactersIgnoringModifiers()
                .map(|c| c.to_string().to_lowercase())
                .unwrap_or_default();
            if plain && self.shortcut(&key, held(NSEventModifierFlags::Shift)) {
                return Bool::YES;
            }
            unsafe { msg_send![super(self), performKeyEquivalent: event] }
        }
    }
);

impl PageView {
    fn has_keyboard(&self) -> bool {
        let Some(first) = self.window().and_then(|w| w.firstResponder()) else {
            return false;
        };
        let first: &AnyObject = first.as_ref();
        first
            .downcast_ref::<NSView>()
            .is_some_and(|view| view.isDescendantOf(self))
    }

    fn shortcut(&self, key: &str, shift: bool) -> bool {
        let Place { app, id } = self.ivars();
        let Ok(page) = page(id) else { return false };
        let ours = match shift {
            true => ["b", "o"].contains(&key),
            // Cmd+N is of the menu, which is asked after this
            false => ["b", "i", "j", "k", "l", "t", "w"].contains(&key),
        };
        if ours {
            send(app, id, "key", json!({ "key": key, "shift": shift }));
            return true;
        }
        let zoom = match key {
            "=" | "+" => page.zoom.get() * 1.1,
            "-" => page.zoom.get() / 1.1,
            "0" => 1.0,
            "r" if !shift => {
                let _ = step_page(app, &page, "reload");
                return true;
            }
            "[" if !shift => {
                let _ = step_page(app, &page, "back");
                return true;
            }
            "]" if !shift => {
                let _ = step_page(app, &page, "forward");
                return true;
            }
            _ => return false,
        };
        set_zoom(app, &page, zoom);
        true
    }
}

fn set_zoom(app: &AppHandle, page: &Page, factor: f64) {
    page.zoom.set(factor.clamp(0.25, 5.0));
    page.apply_zoom();
    send(app, &page.id, "zoom", page.zoom.get().into());
}

// ---- What happens in the page ------------------------------------------------------------------

define_class!(
    // SAFETY: NSObject has no rules for subclasses.
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "SangiPageWatcher"]
    #[ivars = Place]
    struct Watcher;

    unsafe impl NSObjectProtocol for Watcher {}

    impl Watcher {
        #[unsafe(method(observeValueForKeyPath:ofObject:change:context:))]
        fn observe(
            &self,
            key: Option<&NSString>,
            _object: Option<&AnyObject>,
            _change: Option<&NSDictionary<NSKeyValueChangeKey, AnyObject>>,
            _context: *mut c_void,
        ) {
            self.with(|app, page| {
                // Going elsewhere in the same document, or staying in it after all. Of another one
                // it is told when it shows.
                if key.is_some_and(|k| ["URL", "loading"].contains(&k.to_string().as_str())) {
                    if unsafe { page.view.isLoading() } {
                        return;
                    }
                    page.url.replace(address_of(&page.view));
                }
                page.send_state(app);
            });
        }
    }

    unsafe impl WKNavigationDelegate for Watcher {
        #[unsafe(method(webView:decidePolicyForNavigationAction:decisionHandler:))]
        fn decide_action(
            &self,
            _view: &WKWebView,
            action: &WKNavigationAction,
            decide: &Block<dyn Fn(WKNavigationActionPolicy)>,
        ) {
            let (request, frame) = unsafe { (action.request(), action.targetFrame()) };
            let url = url_of(&request);
            let is_main = frame.as_ref().is_some_and(|f| unsafe { f.isMainFrame() });
            if unsafe { action.shouldPerformDownload() } {
                let allowed = self.may_download(&url);
                return decide.call((match allowed {
                    true => WKNavigationActionPolicy::Download,
                    false => WKNavigationActionPolicy::Cancel,
                },));
            }
            let fine = !is_main || is_page_address(&url);
            if !fine {
                // Some sign-ins end at an address that is meant for a program
                self.with(|app, page| {
                    if page.private {
                        send(app, &page.id, "ends-at", url.into());
                    }
                });
            }
            decide.call((match fine {
                true => WKNavigationActionPolicy::Allow,
                false => WKNavigationActionPolicy::Cancel,
            },));
        }

        #[unsafe(method(webView:decidePolicyForNavigationResponse:decisionHandler:))]
        fn decide_response(
            &self,
            _view: &WKWebView,
            response: &WKNavigationResponse,
            decide: &Block<dyn Fn(WKNavigationResponsePolicy)>,
        ) {
            let (answer, shows, is_main) = unsafe {
                (response.response(), response.canShowMIMEType(), response.isForMainFrame())
            };
            let url = answer
                .URL()
                .and_then(|u| u.absoluteString())
                .map(|u| u.to_string())
                .unwrap_or_default();
            let http = answer.downcast_ref::<NSHTTPURLResponse>();
            if !shows || http.is_some_and(is_attachment) {
                let allowed = self.may_download(&url);
                return decide.call((match allowed {
                    true => WKNavigationResponsePolicy::Download,
                    false => WKNavigationResponsePolicy::Cancel,
                },));
            }
            if is_main {
                self.with(|_, page| {
                    page.answered.replace(Some((url, http.map_or(200, |h| h.statusCode()))));
                });
            }
            decide.call((WKNavigationResponsePolicy::Allow,));
        }

        #[unsafe(method(webView:didStartProvisionalNavigation:))]
        fn started(&self, view: &WKWebView, navigation: Option<&WKNavigation>) {
            self.with(|app, page| {
                if page.is_clearing(navigation) {
                    return;
                }
                page.clearing.replace(None);
                page.failed.replace(None);
                page.current.replace(navigation.map(|n| n.retain()));
                send(app, &page.id, "loading", json!({ "url": address_of(view) }));
            });
        }

        #[unsafe(method(webView:didCommitNavigation:))]
        fn committed(&self, view: &WKWebView, navigation: Option<&WKNavigation>) {
            self.with(|app, page| {
                page.url.replace(address_of(view));
                if !page.is_clearing(navigation) {
                    let mut logs = Logs::default();
                    if let Some((url, status)) = page.answered.take() {
                        logs.record(
                            "Network.requestWillBeSent",
                            &json!({ "requestId": "document", "type": "Document", "request": { "method": "GET", "url": url } }),
                        );
                        logs.record(
                            "Network.responseReceived",
                            &json!({ "requestId": "document", "response": { "status": status } }),
                        );
                    }
                    page.logs.replace(logs);
                    page.bodies.borrow_mut().clear();
                }
                page.send_state(app);
            });
        }

        #[unsafe(method(webView:didFinishNavigation:))]
        fn finished(&self, _view: &WKWebView, navigation: Option<&WKNavigation>) {
            self.with(|app, page| {
                if page.is_clearing(navigation) || !page.is_current(navigation) {
                    return;
                }
                page.send_state(app);
                send(app, &page.id, "loaded", json!({ "ok": true, "status": 0 }));
            });
        }

        #[unsafe(method(webView:didFailProvisionalNavigation:withError:))]
        fn failed_to_open(&self, view: &WKWebView, navigation: Option<&WKNavigation>, error: &NSError) {
            self.with(|app, page| {
                // One that is broken off by another ends after that one has begun
                if page.is_clearing(navigation) || !page.is_current(navigation) {
                    return;
                }
                let status = status_of(error);
                if status != 14 {
                    let info = error.userInfo();
                    let tried = info
                        .objectForKey(ns_string!("NSErrorFailingURLStringKey"))
                        .and_then(|u| u.downcast::<NSString>().ok())
                        .map_or_else(|| page.wanted.borrow().clone(), |u| u.to_string());
                    // The page before is still there, and must not be taken for the one that failed
                    let base = NSURL::URLWithString(&NSString::from_str(&tried));
                    let clearing = unsafe { view.loadHTMLString_baseURL(ns_string!(""), base.as_deref()) };
                    page.clearing.replace(clearing);
                    page.url.replace(tried.clone());
                    page.failed.replace(Some(tried));
                }
                page.send_state(app);
                send(app, &page.id, "loaded", json!({ "ok": false, "status": status }));
            });
        }

        #[unsafe(method(webView:didFailNavigation:withError:))]
        fn failed(&self, _view: &WKWebView, navigation: Option<&WKNavigation>, error: &NSError) {
            self.with(|app, page| {
                if page.is_clearing(navigation) || !page.is_current(navigation) {
                    return;
                }
                page.send_state(app);
                // What had arrived is shown, so it only counts as broken off
                let ok = status_of(error) == 14;
                send(app, &page.id, "loaded", json!({ "ok": ok, "status": status_of(error) }));
            });
        }

        #[unsafe(method(webViewWebContentProcessDidTerminate:))]
        fn crashed(&self, _view: &WKWebView) {
            self.with(|app, page| {
                page.question.take().into_iter().for_each(|q| q.answer(false, None));
                send(app, &page.id, "crashed", json!({ "gone": false }));
            });
        }

        #[unsafe(method(webView:navigationAction:didBecomeDownload:))]
        fn action_downloads(&self, _view: &WKWebView, _action: &WKNavigationAction, download: &WKDownload) {
            self.follow(download);
        }

        #[unsafe(method(webView:navigationResponse:didBecomeDownload:))]
        fn response_downloads(&self, _view: &WKWebView, _response: &WKNavigationResponse, download: &WKDownload) {
            self.follow(download);
        }
    }

    unsafe impl WKDownloadDelegate for Watcher {
        #[unsafe(method(download:decideDestinationUsingResponse:suggestedFilename:completionHandler:))]
        fn decide_destination(
            &self,
            download: &WKDownload,
            _response: &NSURLResponse,
            name: &NSString,
            decide: &Block<dyn Fn(*mut NSURL)>,
        ) {
            let folder = dirs::download_dir().or_else(dirs::home_dir).unwrap_or_else(std::env::temp_dir);
            let path = free_name(&folder, &name.to_string());
            DOWNLOADS.with_borrow_mut(|all| {
                for (known, _, to) in all.iter_mut() {
                    if same(Some(&**known), Some(download)) {
                        to.clone_from(&path);
                    }
                }
            });
            let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
            decide.call((Retained::as_ptr(&url).cast_mut(),));
        }

        #[unsafe(method(downloadDidFinish:))]
        fn downloaded(&self, download: &WKDownload) {
            if let Some(path) = forget(download) {
                let Place { app, id } = self.ivars();
                send(app, id, "downloaded", path.to_string_lossy().into());
            }
        }

        #[unsafe(method(download:didFailWithError:resumeData:))]
        fn download_failed(&self, download: &WKDownload, _error: &NSError, _data: Option<&objc2_foundation::NSData>) {
            forget(download);
        }
    }

    unsafe impl WKUIDelegate for Watcher {
        #[unsafe(method_id(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn opens(
            &self,
            _view: &WKWebView,
            configuration: &WKWebViewConfiguration,
            action: &WKNavigationAction,
            _features: &WKWindowFeatures,
        ) -> Option<Retained<WKWebView>> {
            self.open_popup(configuration, action)
        }

        #[unsafe(method(webViewDidClose:))]
        fn closed(&self, _view: &WKWebView) {
            let Place { app, id } = self.ivars();
            send(app, id, "closed", Value::Null);
        }

        #[unsafe(method(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn alerts(&self, _view: &WKWebView, message: &NSString, _frame: &WKFrameInfo, done: &Block<dyn Fn()>) {
            self.ask("alert", message, "", Question::Alert(done.copy()));
        }

        #[unsafe(method(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:))]
        fn confirms(&self, _view: &WKWebView, message: &NSString, _frame: &WKFrameInfo, done: &Block<dyn Fn(Bool)>) {
            self.ask("confirm", message, "", Question::Confirm(done.copy()));
        }

        #[unsafe(method(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:))]
        fn prompts(
            &self,
            _view: &WKWebView,
            message: &NSString,
            suggested: Option<&NSString>,
            _frame: &WKFrameInfo,
            done: &Block<dyn Fn(*mut NSString)>,
        ) {
            let suggested = suggested.map(|s| s.to_string()).unwrap_or_default();
            self.ask("prompt", message, &suggested, Question::Prompt(done.copy(), suggested.clone()));
        }

        #[unsafe(method(webView:runOpenPanelWithParameters:initiatedByFrame:completionHandler:))]
        fn picks_files(
            &self,
            view: &WKWebView,
            wanted: &WKOpenPanelParameters,
            _frame: &WKFrameInfo,
            done: &Block<dyn Fn(*mut NSArray<NSURL>)>,
        ) {
            // An agent cannot use it, and nobody else has asked for it
            let by_agent = page(&self.ivars().id).is_ok_and(|p| p.agent.get());
            let panel: Option<Retained<NSOpenPanel>> = unsafe { msg_send![NSOpenPanel::class(), openPanel] };
            let (Some(panel), Some(window), false) = (panel, view.window(), by_agent) else {
                return done.call((null_mut(),));
            };
            panel.setCanChooseFiles(true);
            panel.setAllowsMultipleSelection(unsafe { wanted.allowsMultipleSelection() });
            panel.setCanChooseDirectories(unsafe { wanted.allowsDirectories() });
            let done = done.copy();
            let chosen = panel.clone();
            let answered = RcBlock::new(move |response: NSModalResponse| {
                if response == NSModalResponseOK {
                    done.call((Retained::as_ptr(&chosen.URLs()).cast_mut(),));
                } else {
                    done.call((null_mut(),));
                }
            });
            panel.beginSheetModalForWindow_completionHandler(&window, &answered);
        }
    }

    unsafe impl WKScriptMessageHandler for Watcher {
        #[unsafe(method(userContentController:didReceiveScriptMessage:))]
        fn hears(&self, _controller: &WKUserContentController, message: &WKScriptMessage) {
            let (body, from, name) = unsafe { (message.body(), message.webView(), message.name()) };
            let Some(from) = from else { return };
            let Ok(body) = body.downcast::<NSString>() else { return };
            let Ok(told) = serde_json::from_str::<Value>(&body.to_string()) else { return };
            // Pages that another one opened share its scripts, and with them this watcher
            let page = PAGES.with_borrow(|pages| {
                pages
                    .values()
                    .find(|p| same(Some(&**p.view.as_super()), Some(&*from)))
                    .cloned()
            });
            let Some(page) = page else { return };
            let method = told["method"].as_str().unwrap_or_default();
            let params = &told["params"];
            // The first is written by the page itself, which can only say what is in its own logs
            if name.to_string() == "sangiLogs" {
                match method {
                    "Sangi.body" => page.keep_body(
                        params["requestId"].as_str().unwrap_or_default(),
                        params["body"].as_str().unwrap_or_default(),
                    ),
                    _ => page.logs.borrow_mut().record(method, params),
                }
                return;
            }
            let app = &self.ivars().app;
            match method {
                "Sangi.icon" => send(app, &page.id, "icon", params["url"].clone()),
                _ => send(app, &page.id, "cdp", json!({ "method": method, "params": params })),
            }
        }
    }
);

impl Watcher {
    fn new(mtm: MainThreadMarker, app: &AppHandle, id: &str) -> Retained<Self> {
        let place = Place {
            app: app.clone(),
            id: id.to_string(),
        };
        let watcher = Self::alloc(mtm).set_ivars(place);
        unsafe { msg_send![super(watcher), init] }
    }

    fn with(&self, work: impl FnOnce(&AppHandle, &Page)) {
        let Place { app, id } = self.ivars();
        if let Ok(page) = page(id) {
            work(app, &page);
        }
    }

    /// Only asked when the user, or an agent, did something: WebKit blocks the others itself.
    fn open_popup(
        &self,
        configuration: &WKWebViewConfiguration,
        action: &WKNavigationAction,
    ) -> Option<Retained<WKWebView>> {
        let Place { app, id } = self.ivars();
        let opener = page(id).ok()?;
        let url = url_of(&*unsafe { action.request() });
        if !url.is_empty() && !is_page_address(&url) {
            return None;
        }
        let number = POPUPS.get() + 1;
        POPUPS.set(number);
        let name = format!("popup-{number}");
        let by_agent = opener.agent.get();
        let root = opener.private.then_some(opener.root.as_str());
        let made = build(self.mtm(), app, &name, None, by_agent, root, Some(configuration)).ok()?;
        send(app, &name, "popup", json!({ "opener": id, "url": url, "private": opener.private }));
        Some(made.view.clone().into_super())
    }

    fn ask(&self, kind: &str, message: &NSString, suggested: &str, question: Question) {
        let Place { app, id } = self.ivars();
        let Ok(page) = page(id) else {
            return question.answer(false, None);
        };
        if let Some(before) = page.question.replace(Some(question)) {
            before.answer(false, None);
        }
        let params = json!({ "type": kind, "message": message.to_string(), "defaultPrompt": suggested });
        send(
            app,
            id,
            "cdp",
            json!({ "method": "Page.javascriptDialogOpening", "params": params }),
        );
    }

    /// The user's downloads are saved, those of an agent are not.
    fn may_download(&self, url: &str) -> bool {
        let Place { app, id } = self.ivars();
        let by_agent = page(id).is_ok_and(|p| p.agent.get());
        if by_agent {
            send(app, id, "download-refused", url.into());
        }
        !by_agent
    }

    fn follow(&self, download: &WKDownload) {
        unsafe { download.setDelegate(Some(ProtocolObject::from_ref(self))) };
        let entry = (download.retain(), self.retain(), PathBuf::new());
        DOWNLOADS.with_borrow_mut(|all| all.push(entry));
    }
}

fn forget(download: &WKDownload) -> Option<PathBuf> {
    DOWNLOADS.with_borrow_mut(|all| {
        let at = all
            .iter()
            .position(|(known, _, _)| same(Some(&**known), Some(download)))?;
        Some(all.swap_remove(at).2)
    })
}

/// A name that no file in the folder has yet, as WebKit writes over nothing.
fn free_name(folder: &Path, suggested: &str) -> PathBuf {
    let name = Path::new(suggested)
        .file_name()
        .map_or_else(|| "download".into(), |n| n.to_string_lossy().to_string());
    let (stem, end) = match name.rsplit_once('.') {
        Some((stem, end)) if !stem.is_empty() => (stem.to_string(), format!(".{end}")),
        _ => (name.clone(), String::new()),
    };
    std::iter::once(folder.join(&name))
        .chain((1..).map(|n| folder.join(format!("{stem} ({n}){end}"))))
        .find(|path| !path.exists())
        .unwrap_or_else(|| folder.join(name))
}

fn is_attachment(answer: &NSHTTPURLResponse) -> bool {
    answer
        .valueForHTTPHeaderField(ns_string!("Content-Disposition"))
        .is_some_and(|how| {
            let how = how.to_string();
            let kind = how.split(';').next().unwrap_or_default().trim();
            kind.eq_ignore_ascii_case("attachment")
        })
}

fn url_of(request: &NSURLRequest) -> String {
    request
        .URL()
        .and_then(|u| u.absoluteString())
        .map(|u| u.to_string())
        .unwrap_or_default()
}

fn address_of(view: &WKWebView) -> String {
    unsafe { view.URL() }
        .and_then(|u| u.absoluteString())
        .map_or_else(|| "about:blank".to_string(), |u| u.to_string())
}

// ---- Making pages ------------------------------------------------------------------------------

/// Sign-ins and everything else the sites store. macOS 13 can only keep one such storage, the
/// app's own, so there these last until the app is closed.
fn storage(mtm: MainThreadMarker) -> Retained<WKWebsiteDataStore> {
    STORAGE.with_borrow_mut(|known| {
        known
            .get_or_insert_with(|| unsafe {
                let system = NSProcessInfo::processInfo().operatingSystemVersion();
                if system.majorVersion >= 14 {
                    WKWebsiteDataStore::dataStoreForIdentifier(&NSUUID::from_bytes(STORE), mtm)
                } else {
                    WKWebsiteDataStore::nonPersistentDataStore(mtm)
                }
            })
            .clone()
    })
}

fn world(mtm: MainThreadMarker) -> Retained<WKContentWorld> {
    unsafe { WKContentWorld::worldWithName(ns_string!("sangi"), mtm) }
}

fn configure(
    mtm: MainThreadMarker,
    watcher: &Watcher,
    private: bool,
) -> Retained<WKWebViewConfiguration> {
    unsafe {
        let configuration = WKWebViewConfiguration::new(mtm);
        let store = match private {
            true => WKWebsiteDataStore::nonPersistentDataStore(mtm),
            false => storage(mtm),
        };
        configuration.setWebsiteDataStore(&store);
        // Sites send what looks like no browser away
        configuration
            .setApplicationNameForUserAgent(Some(ns_string!("Version/18.5 Safari/605.1.15")));
        let preferences = configuration.preferences();
        preferences.setJavaScriptCanOpenWindowsAutomatically(false);
        preferences.setElementFullscreenEnabled(true);
        let set = |key: &str, value: &NSNumber| {
            preferences.setValue_forKey(Some(value), &NSString::from_str(key));
        };
        set("developerExtrasEnabled", &NSNumber::numberWithBool(true));
        // An agent goes on working in a page that is not on screen
        if preferences.respondsToSelector(sel!(setInactiveSchedulingPolicy:)) {
            set(
                "inactiveSchedulingPolicy",
                &NSNumber::numberWithInteger(WKInactiveSchedulingPolicy::None.0),
            );
        }
        let controller = configuration.userContentController();
        let handler = ProtocolObject::from_ref(watcher);
        let (own, theirs) = (world(mtm), WKContentWorld::pageWorld(mtm));
        for (name, script, world) in [
            ("sangi", PAGE_SCRIPT, &own),
            ("sangiLogs", LOGS_SCRIPT, &theirs),
        ] {
            if private && name == "sangiLogs" {
                continue;
            }
            controller.addScriptMessageHandler_contentWorld_name(
                handler,
                world,
                &NSString::from_str(name),
            );
            controller.addUserScript(
                &WKUserScript::initWithSource_injectionTime_forMainFrameOnly_inContentWorld(
                    WKUserScript::alloc(mtm),
                    &NSString::from_str(script),
                    WKUserScriptInjectionTime::AtDocumentStart,
                    true,
                    world,
                ),
            );
        }
        configuration
    }
}

fn window_of(app: &AppHandle) -> Result<Retained<NSWindow>, String> {
    let window = app
        .get_webview_window("main")
        .ok_or("The window is closed.")?;
    let window = window.ns_window().map_err(text)?.cast::<NSWindow>();
    unsafe { Retained::retain(window) }.ok_or_else(|| "The window is closed.".to_string())
}

fn build(
    mtm: MainThreadMarker,
    app: &AppHandle,
    id: &str,
    bounds: Option<Bounds>,
    by_agent: bool,
    private: Option<&str>,
    given: Option<&WKWebViewConfiguration>,
) -> Result<Rc<Page>, String> {
    if PAGES.with_borrow(|pages| pages.len() >= MAX_PAGES) {
        return Err("Too many pages are open. Close some first.".to_string());
    }
    let window = window_of(app)?;
    let parent = window.contentView().ok_or("The window is closed.")?;
    let watcher = Watcher::new(mtm, app, id);
    // One that is opened by another page has to be made of what WebKit gives for it
    let configuration = given.map_or_else(|| configure(mtm, &watcher, private.is_some()), |c| c.retain());
    let place = Place {
        app: app.clone(),
        id: id.to_string(),
    };
    let unit = window.backingScaleFactor();
    let size = bounds.map_or(((1280.0 * unit) as u32, (800.0 * unit) as u32), |b| {
        (b.width, b.height)
    });
    let frame = NSRect::new(NSPoint::new(OUT_OF_SIGHT, 0.0), NSSize::new(1280.0, 800.0));
    let view = PageView::alloc(mtm).set_ivars(place);
    let view: Retained<PageView> =
        unsafe { msg_send![super(view), initWithFrame: frame, configuration: &*configuration] };
    // Docked they would cover the app, and beside a view that is hidden they do not dock
    let dock = NSView::new(mtm);
    dock.setHidden(true);
    unsafe {
        view.setNavigationDelegate(Some(ProtocolObject::from_ref(&*watcher)));
        view.setUIDelegate(Some(ProtocolObject::from_ref(&*watcher)));
        view.setAllowsBackForwardNavigationGestures(true);
        view.setAllowsMagnification(true);
        view.setInspectable(true);
        if view.respondsToSelector(sel!(_setInspectorAttachmentView:)) {
            let _: () = msg_send![&view, _setInspectorAttachmentView: &*dock];
        }
        // Stays where it is below the top when the window changes its height
        view.setAutoresizingMask(NSAutoresizingMaskOptions::ViewMinYMargin);
        for key in WATCHED {
            view.addObserver_forKeyPath_options_context(
                &watcher,
                &NSString::from_str(key),
                NSKeyValueObservingOptions::New,
                null_mut(),
            );
        }
        parent.addSubview(&view);
    }
    let page = Rc::new(Page {
        id: id.to_string(),
        view,
        watcher,
        logs: RefCell::default(),
        bodies: RefCell::default(),
        agent: Cell::new(by_agent),
        private: private.is_some(),
        root: private.unwrap_or_default().to_string(),
        bounds: Cell::new(bounds),
        size: Cell::new(size),
        own_size: Cell::default(),
        question: RefCell::default(),
        url: RefCell::new("about:blank".to_string()),
        wanted: RefCell::default(),
        current: RefCell::default(),
        clearing: RefCell::default(),
        failed: RefCell::default(),
        answered: RefCell::default(),
        zoom: Cell::new(1.0),
        scale: Cell::new(1.0),
        _dock: dock,
    });
    page.lay_out(None);
    PAGES.with_borrow_mut(|pages| pages.insert(id.to_string(), page.clone()));
    Ok(page)
}

pub async fn open(
    app: AppHandle,
    id: String,
    url: String,
    bounds: Option<Bounds>,
    by_agent: bool,
    private: bool,
) -> Result<(), String> {
    if !is_page_address(&url) {
        return Err(format!("The browser cannot open {url}"));
    }
    let handle = app.clone();
    on_main(&app, move |mtm| {
        let opened = build(mtm, &handle, &id, bounds, by_agent, private.then_some(id.as_str()), None)?.load(&url);
        if opened.is_err() {
            // The app knows nothing of a page that could not be opened
            drop(PAGES.with_borrow_mut(|pages| pages.remove(&id)));
        }
        opened
    })
    .await
}

pub async fn close(app: AppHandle, id: String) -> Result<(), String> {
    on_main(&app, move |_| {
        let closed: Vec<_> = PAGES.with_borrow_mut(|pages| {
            pages.extract_if(|other, page| *other == id || (page.private && page.root == id)).collect()
        });
        drop(closed);
        Ok(())
    })
    .await
}

/// Shows the page there, or moves it out of sight. With both it gets its size but is not seen.
pub async fn place(
    app: AppHandle,
    id: String,
    bounds: Option<Bounds>,
    hidden: bool,
) -> Result<(), String> {
    on_main(&app, move |_| {
        let page = page(&id)?;
        if let Some(b) = bounds {
            page.size.set((b.width, b.height));
        }
        page.bounds.set(bounds.filter(|_| !hidden));
        page.lay_out(None);
        Ok(())
    })
    .await
}

/// WebKit follows the window by itself.
pub fn window_moved() {}

pub async fn go(app: AppHandle, id: String, url: String) -> Result<(), String> {
    if !is_page_address(&url) {
        return Err(format!("The browser cannot open {url}"));
    }
    let asking = app.clone();
    on_main(&app, move |_| {
        let page = page(&id)?;
        // It cannot go anywhere while it waits for an answer
        page.answer(&asking, false, None);
        page.load(&url)
    })
    .await
}

fn step_page(app: &AppHandle, page: &Page, action: &str) -> Result<(), String> {
    // It cannot go anywhere while it waits for an answer
    if matches!(action, "back" | "forward" | "reload") {
        page.answer(app, false, None);
    }
    let failed = page.failed.borrow().clone();
    let view = &page.view;
    unsafe {
        match (action, failed) {
            ("back", Some(_)) => {
                // What failed is not in the history, so the current one is that before it
                if let Some(item) = view.backForwardList().currentItem() {
                    view.goToBackForwardListItem(&item);
                }
            }
            ("back", None) => drop(view.goBack()),
            ("forward", _) => drop(view.goForward()),
            ("reload", Some(url)) => page.load(&url)?,
            ("reload", None) if page.has_shown() => drop(view.reload()),
            ("reload", None) => {
                let wanted = page.wanted.borrow().clone();
                if !wanted.is_empty() {
                    page.load(&wanted)?;
                }
            }
            ("stop", _) => view.stopLoading(),
            ("focus", _) => {
                if let Some(window) = view.window() {
                    window.makeFirstResponder(Some(view));
                }
            }
            ("devtools", _) => {
                // Not public, and the only way to open it from here
                let known: bool = view.respondsToSelector(sel!(_inspector));
                if !known {
                    return Err("The developer tools can be opened from the Develop menu of Safari.".into());
                }
                let inspector: Option<Retained<AnyObject>> = msg_send![view, _inspector];
                if let Some(inspector) = inspector {
                    let _: () = msg_send![&inspector, show];
                }
            }
            _ => return Err(format!("Unknown action {action}")),
        }
    }
    Ok(())
}

pub async fn step(app: AppHandle, id: String, action: String) -> Result<(), String> {
    let handle = app.clone();
    on_main(&app, move |_| {
        // Gives the keyboard back to the app
        if action == "leave" {
            let window = handle
                .get_webview_window("main")
                .ok_or("The window is closed.")?;
            return AsRef::<tauri::Webview>::as_ref(&window)
                .set_focus()
                .map_err(text);
        }
        step_page(&handle, &*page(&id)?, &action)
    })
    .await
}

pub async fn zoom(app: AppHandle, id: String, factor: f64) -> Result<(), String> {
    let handle = app.clone();
    on_main(&app, move |_| {
        set_zoom(&handle, &*page(&id)?, factor);
        Ok(())
    })
    .await
}

/// Notes whether an agent is at work in the page.
pub async fn agent(app: AppHandle, id: String, active: bool) -> Result<(), String> {
    on_main(&app, move |_| {
        page(&id)?.agent.set(active);
        Ok(())
    })
    .await
}

pub async fn logs(app: AppHandle, id: String) -> Result<Logs, String> {
    on_main(&app, move |_| Ok(page(&id)?.logs.borrow().clone())).await
}

/// Forgets sign-ins, cookies and everything else sites have stored.
pub async fn clear(app: AppHandle) -> Result<(), String> {
    let (tx, rx) = oneshot::channel();
    on_main(&app, move |mtm| {
        let tx = Cell::new(Some(tx));
        let done = RcBlock::new(move || {
            if let Some(tx) = tx.take() {
                let _ = tx.send(());
            }
        });
        unsafe {
            storage(mtm).removeDataOfTypes_modifiedSince_completionHandler(
                &WKWebsiteDataStore::allWebsiteDataTypes(mtm),
                &NSDate::dateWithTimeIntervalSince1970(0.0),
                &done,
            );
        }
        Ok(())
    })
    .await?;
    let _ = tokio::time::timeout(ANSWER_WAIT, rx).await;
    Ok(())
}

pub fn close_all() {
    let pages = PAGES.take();
    drop(pages);
}

// ---- The DevTools protocol, as far as the app uses it ------------------------------------------

#[derive(Clone, Copy, PartialEq)]
enum World {
    /// That of our script, which sees the document but not what the page's scripts know.
    Ours,
    Theirs,
}

/// What a script threw, as WebKit words it.
fn problem(error: &NSError) -> String {
    let message = error
        .userInfo()
        .objectForKey(ns_string!("WKJavaScriptExceptionMessage"))
        .and_then(|m| m.downcast::<NSString>().ok())
        .map_or_else(|| error.localizedDescription().to_string(), |m| m.to_string());
    message.strip_prefix("Error: ").unwrap_or(&message).to_string()
}

/// Runs the body of an async function in the page. It has to return JSON as text.
async fn run(
    app: &AppHandle,
    id: &str,
    world_of: World,
    body: String,
    values: Vec<(&'static str, String)>,
) -> Result<Value, String> {
    let (tx, rx) = oneshot::channel();
    let id = id.to_string();
    on_main(app, move |mtm| {
        let page = page(&id)?;
        let tx = Cell::new(Some(tx));
        let done = RcBlock::new(move |value: *mut AnyObject, error: *mut NSError| {
            let answer = match unsafe { (value.as_ref(), error.as_ref()) } {
                (_, Some(error)) => Err(problem(error)),
                (Some(value), None) => Ok(value
                    .downcast_ref::<NSString>()
                    .and_then(|v| serde_json::from_str(&v.to_string()).ok())
                    .unwrap_or_default()),
                (None, None) => Ok(Value::Null),
            };
            if let Some(tx) = tx.take() {
                let _ = tx.send(answer);
            }
        });
        let names: Vec<_> = values.iter().map(|(name, _)| NSString::from_str(name)).collect();
        let given: Vec<Retained<AnyObject>> = values
            .iter()
            .map(|(_, value)| NSString::from_str(value).into())
            .collect();
        let names: Vec<&NSString> = names.iter().map(|n| &**n).collect();
        let arguments = NSDictionary::from_retained_objects(&names, &given);
        let place = match world_of {
            World::Ours => world(mtm),
            World::Theirs => unsafe { WKContentWorld::pageWorld(mtm) },
        };
        unsafe {
            page.view
                .callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                    &NSString::from_str(&body),
                    Some(&arguments),
                    None,
                    &place,
                    Some(&done),
                );
        }
        Ok(())
    })
    .await?;
    match tokio::time::timeout(ANSWER_WAIT, rx).await {
        Ok(answer) => answer.map_err(|_| "This page is closed.".to_string())?,
        Err(_) => Err("The page did not answer.".to_string()),
    }
}

const NO_SCRIPT: &str = "sangi: no script";

/// Runs something with our script, which an empty page that another one opened does not have yet.
async fn with_script(
    app: &AppHandle,
    id: &str,
    body: String,
    values: Vec<(&'static str, String)>,
) -> Result<Value, String> {
    let guarded = format!("if (!globalThis.__sangi) throw new Error('{NO_SCRIPT}');\n{body}");
    match run(app, id, World::Ours, guarded, values.clone()).await {
        Err(why) if why.contains(NO_SCRIPT) => {
            run(app, id, World::Ours, format!("{PAGE_SCRIPT}\n{body}"), values).await
        }
        answer => answer,
    }
}

async fn call(app: &AppHandle, id: &str, method: &str, params: &Value) -> Result<Value, String> {
    with_script(
        app,
        id,
        "return JSON.stringify(await __sangi.call(method, JSON.parse(params)));".to_string(),
        vec![("method", method.to_string()), ("params", params.to_string())],
    )
    .await
}

/// Runs a method of the DevTools protocol in the page.
pub async fn cdp(app: AppHandle, id: String, method: String, params: Value) -> Result<Value, String> {
    let number = |key: &str| params[key].as_f64();
    if method != "Page.handleJavaScriptDialog" {
        let id = id.clone();
        on_main(&app, move |_| match page(&id)?.private {
            true => Err("This page is closed.".to_string()),
            false => Ok(()),
        })
        .await?;
    }
    match method.as_str() {
        "Page.handleJavaScriptDialog" => {
            let asking = app.clone();
            on_main(&app, move |_| {
                let accept = params["accept"].as_bool().unwrap_or(false);
                let reply = params["promptText"].as_str();
                if page(&id)?.answer(&asking, accept, reply) {
                    Ok(json!({}))
                } else {
                    Err("The page is not asking anything.".to_string())
                }
            })
            .await
        }
        // Always on, or nothing that WebKit has
        "Runtime.enable"
        | "Log.enable"
        | "DOM.enable"
        | "Overlay.enable"
        | "Page.enable"
        | "Emulation.setFocusEmulationEnabled"
        | "Emulation.setTouchEmulationEnabled"
        | "Runtime.terminateExecution" => on_main(&app, move |_| page(&id).map(|_| json!({}))).await,
        "Page.getNavigationHistory" => {
            on_main(&app, move |_| {
                let url = page(&id)?.url.borrow().clone();
                Ok(json!({ "currentIndex": 0, "entries": [{ "url": url }] }))
            })
            .await
        }
        "Network.getResponseBody" => {
            on_main(&app, move |_| {
                let wanted = params["requestId"].as_str().unwrap_or_default();
                let page = page(&id)?;
                let bodies = page.bodies.borrow();
                bodies
                    .iter()
                    .find(|(known, _)| known == wanted)
                    .map(|(_, body)| json!({ "body": body, "base64Encoded": false }))
                    .ok_or_else(|| "No resource with given identifier found".to_string())
            })
            .await
        }
        "Emulation.setEmulatedMedia" => {
            let wanted = params["features"]
                .as_array()
                .and_then(|all| all.iter().find(|f| f["name"] == "prefers-color-scheme"))
                .and_then(|f| f["value"].as_str())
                .unwrap_or_default()
                .to_string();
            on_main(&app, move |_| {
                let name = unsafe {
                    match wanted.as_str() {
                        "light" => Some(NSAppearanceNameAqua),
                        "dark" => Some(NSAppearanceNameDarkAqua),
                        _ => None,
                    }
                };
                let look = name.and_then(NSAppearance::appearanceNamed);
                page(&id)?.view.setAppearance(look.as_deref());
                Ok(json!({}))
            })
            .await
        }
        "Emulation.setDeviceMetricsOverride" | "Emulation.clearDeviceMetricsOverride" => {
            let scale = match method.starts_with("Emulation.set") {
                true => number("scale").unwrap_or(1.0).clamp(0.05, 1.0),
                false => 1.0,
            };
            let size = number("width").zip(number("height"));
            on_main(&app, move |_| {
                let page = page(&id)?;
                page.scale.set(scale);
                let before = page.own_size.take();
                let wanted = match size {
                    Some((width, height)) => {
                        page.own_size.set(before.or(Some(page.size.get())));
                        let unit = page.view.window().map_or(1.0, |w| w.backingScaleFactor());
                        let of = |length: f64| (length * scale * page.zoom.get() * unit).round() as u32;
                        Some((of(width), of(height)))
                    }
                    None => before,
                };
                // Out of sight nobody gives it a place that has this size
                if let (Some(wanted), None) = (wanted, page.bounds.get()) {
                    page.size.set(wanted);
                    page.lay_out(None);
                }
                page.apply_zoom();
                Ok(json!({}))
            })
            .await
        }
        "Page.captureScreenshot" => picture(&app, &id, &params).await,
        "Runtime.evaluate" => evaluate(&app, &id, params["expression"].as_str().unwrap_or_default()).await,
        "Runtime.callFunctionOn" => call_on(&app, &id, &params).await,
        "Input.dispatchMouseEvent" => {
            // The app gives places in what is drawn, and the page counts in its own pixels
            let scale = on_main(&app, {
                let id = id.clone();
                move |_| Ok(page(&id)?.scale.get())
            })
            .await?;
            let mut event = params.clone();
            for key in ["x", "y"] {
                event[key] = json!(number(key).unwrap_or_default() / scale);
            }
            call(&app, &id, &method, &event).await
        }
        _ => call(&app, &id, &method, &params).await,
    }
    .map_err(|why| match why.as_str() {
        "The page did not answer." => format!("The page did not answer ({method})."),
        _ => why,
    })
}

/// Runs what an agent wrote among the scripts of the page.
async fn evaluate(app: &AppHandle, id: &str, code: &str) -> Result<Value, String> {
    let mut wrong = String::new();
    for body in bodies(code) {
        match run(app, id, World::Theirs, body, Vec::new()).await {
            // It did not run at all: what is thrown while it runs is part of the answer
            Err(why) if why.starts_with("SyntaxError") => wrong = why,
            answer => return answer,
        }
    }
    Ok(json!({ "exceptionDetails": { "text": wrong, "exception": { "description": wrong } } }))
}

const COMPONENTS: &str = r#"
const el = document.querySelector("[" + mark + "]");
const found = [];
const key = el && Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
for (let f = key && el[key]; f && found.length < 6; f = f.return) {
  const type = f.type && (f.type.render || f.type.type || f.type);
  const label = typeof type === "function" ? type.displayName || type.name : "";
  if (label && label.length > 2 && found[found.length - 1] !== label) found.push(label);
}
return JSON.stringify(found);"#;

async fn call_on(app: &AppHandle, id: &str, params: &Value) -> Result<Value, String> {
    let node = params["objectId"].as_str().unwrap_or_default().to_string();
    let function = params["functionDeclaration"].as_str().unwrap_or_default();
    let values: Vec<_> = params["arguments"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|a| a["value"].clone())
        .collect();
    let mut answer = with_script(
        app,
        id,
        format!("return JSON.stringify(await __sangi.on(node, JSON.parse(values), ({function})));"),
        vec![("node", node.clone()), ("values", json!(values).to_string())],
    )
    .await?;
    // Which components an element is part of is known only among the page's own scripts
    if function.contains("__reactFiber$") {
        let mark = "data-sangi-picked";
        let marked = |on: bool| {
            with_script(
                app,
                id,
                format!("__sangi.mark(node, '{mark}', {on}); return '{{}}';"),
                vec![("node", node.clone())],
            )
        };
        if marked(true).await.is_ok() {
            let found = run(app, id, World::Theirs, COMPONENTS.to_string(), vec![("mark", mark.to_string())]).await;
            let _ = marked(false).await;
            if let (Ok(Value::Array(found)), Some(value)) = (found, answer.pointer_mut("/result/value")) {
                value["components"] = found.into();
            }
        }
    }
    Ok(answer)
}

async fn picture(app: &AppHandle, id: &str, params: &Value) -> Result<Value, String> {
    let is_png = params["format"] == "png";
    let quality = params["quality"].as_f64().unwrap_or(80.0) / 100.0;
    let metrics = call(app, id, "Page.getLayoutMetrics", &json!({})).await?;
    let ratio = call(app, id, "Sangi.ratio", &json!({})).await?["ratio"]
        .as_f64()
        .unwrap_or(1.0);
    let view = |key: &str| metrics["cssVisualViewport"][key].as_f64().unwrap_or_default();
    let clip = params.get("clip").filter(|c| c.is_object());
    let of = |key: &str| clip.and_then(|c| c[key].as_f64());
    let (left, top) = (of("x").unwrap_or(view("pageX")), of("y").unwrap_or(view("pageY")));
    let (width, height) = (
        of("width").unwrap_or(view("clientWidth")),
        of("height").unwrap_or(view("clientHeight")),
    );
    let beyond = params["captureBeyondViewport"] == true
        && (top < view("pageY") || top + height > view("pageY") + view("clientHeight") + 1.0);
    if beyond {
        // WebKit pictures only what the view shows, so the view is made as tall as it has to be
        let tall = id.to_string();
        on_main(app, move |_| {
            let page = page(&tall)?;
            page.lay_out(Some((top + height) * page.zoom.get() * page.scale.get()));
            Ok(())
        })
        .await?;
        let script = "scrollTo({ left: 0, top: 0, behavior: 'instant' }); return '{}';";
        let _ = run(app, id, World::Ours, script.to_string(), Vec::new()).await;
    }
    let _ = call(app, id, "Sangi.drawn", &json!({})).await;
    let origin = match beyond {
        true => (left, top),
        false => (left - view("pageX"), top - view("pageY")),
    };
    let shrink = of("scale");
    let (tx, rx) = oneshot::channel();
    let taking = id.to_string();
    let asked = on_main(app, move |mtm| {
        let page = page(&taking)?;
        let zoom = page.zoom.get() * page.scale.get();
        let unit = page.view.window().map_or(1.0, |w| w.backingScaleFactor());
        let tx = Cell::new(Some(tx));
        let done = RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
            let data = unsafe { image.as_ref() }
                .and_then(|image| encode(image, is_png, quality))
                .ok_or_else(|| "The page could not be pictured.".to_string());
            if let Some(tx) = tx.take() {
                let _ = tx.send(data);
            }
        });
        unsafe {
            let how = WKSnapshotConfiguration::new(mtm);
            how.setRect(NSRect::new(
                NSPoint::new(origin.0 * zoom, origin.1 * zoom),
                NSSize::new(width * zoom, height * zoom),
            ));
            if let Some(shrink) = shrink {
                let pixels = width * shrink * ratio * page.scale.get();
                how.setSnapshotWidth(Some(&NSNumber::numberWithDouble((pixels / unit).max(1.0))));
            }
            // A window that is covered draws nothing new, and waiting for that would never end
            how.setAfterScreenUpdates(false);
            page.view
                .takeSnapshotWithConfiguration_completionHandler(Some(&how), &done);
        }
        Ok(())
    })
    .await;
    let taken = match asked {
        Ok(()) => tokio::time::timeout(ANSWER_WAIT, rx).await,
        Err(why) => return Err(why),
    };
    if beyond {
        let back = id.to_string();
        on_main(app, move |_| {
            page(&back)?.lay_out(None);
            Ok(())
        })
        .await?;
        let script = format!(
            "scrollTo({{ left: {}, top: {}, behavior: 'instant' }}); return '{{}}';",
            view("pageX"),
            view("pageY")
        );
        let _ = run(app, id, World::Ours, script, Vec::new()).await;
    }
    match taken {
        Ok(data) => Ok(json!({ "data": data.map_err(|_| "This page is closed.".to_string())?? })),
        Err(_) => Err("The page did not answer.".to_string()),
    }
}

fn encode(image: &NSImage, is_png: bool, quality: f64) -> Option<String> {
    use base64::Engine;
    let bitmap = NSBitmapImageRep::imageRepWithData(&*image.TIFFRepresentation()?)?;
    let quality = NSNumber::numberWithDouble(quality);
    let kind = match is_png {
        true => NSBitmapImageFileType::PNG,
        false => NSBitmapImageFileType::JPEG,
    };
    let data = unsafe {
        let how: Retained<NSDictionary<NSBitmapImageRepPropertyKey, AnyObject>> =
            NSDictionary::from_retained_objects(&[NSImageCompressionFactor], &[quality.into()]);
        bitmap.representationUsingType_properties(kind, &how)
    }?;
    Some(base64::engine::general_purpose::STANDARD.encode(data.to_vec()))
}

#[cfg(test)]
mod tests {
    use super::encoded;

    #[test]
    fn writes_addresses_as_every_macos_takes_them() {
        for (typed, wanted) in [
            ("https://de.wikipedia.org/wiki/Köln", "https://de.wikipedia.org/wiki/K%C3%B6ln"),
            ("http://[::1]:3000/my page?a[]=1|2#x", "http://[::1]:3000/my%20page?a%5B%5D=1%7C2#x"),
            ("file:///Users/me/a%20b.html", "file:///Users/me/a%20b.html"),
            ("about:blank", "about:blank"),
        ] {
            assert_eq!(encoded(typed).as_deref(), Some(wanted));
        }
        assert_eq!(encoded("http://[x"), None);
    }
}
