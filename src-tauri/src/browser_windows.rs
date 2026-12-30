//! Pages in WebView2, which is Chromium. They live on the main thread, where the window is.

use super::{is_page_address, Bounds, Logs};
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, VecDeque};
use std::rc::Rc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{
    take_pwstr, AcceleratorKeyPressedEventHandler, CallDevToolsProtocolMethodCompletedHandler,
    DevToolsProtocolEventReceivedEventHandler, DocumentTitleChangedEventHandler,
    DownloadStartingEventHandler, FaviconChangedEventHandler, HistoryChangedEventHandler,
    NavigationCompletedEventHandler, NavigationStartingEventHandler,
    NewWindowRequestedEventHandler, ProcessFailedEventHandler, ScriptDialogOpeningEventHandler,
    SourceChangedEventHandler,
    WindowCloseRequestedEventHandler, ZoomFactorChangedEventHandler,
};
use windows::core::{Interface, BOOL, HSTRING, PWSTR};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_CONTROL, VK_MENU, VK_SHIFT};
use wry::dpi::{PhysicalPosition, PhysicalSize};
use wry::{
    NewWindowResponse, Rect, WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows,
    WebViewExtWindows,
};

/// Kept drawn but out of sight: a hidden page does not paint, so it has no screenshots.
const OUT_OF_SIGHT: i32 = -20_000;
const MAX_PAGES: usize = 40;
const ANSWER_WAIT: Duration = Duration::from_secs(30);

const KEPT_EVENTS: [&str; 6] = [
    "Runtime.consoleAPICalled",
    "Runtime.exceptionThrown",
    "Log.entryAdded",
    "Network.requestWillBeSent",
    "Network.responseReceived",
    "Network.loadingFailed",
];
const SENT_EVENTS: [&str; 3] = [
    "Page.domContentEventFired",
    "Overlay.inspectNodeRequested",
    "Overlay.inspectModeCanceled",
];

struct Page {
    view: WebView,
    logs: Rc<RefCell<Logs>>,
    /// Whether an agent is at work in it, which may not download anything.
    agent: Rc<Cell<bool>>,
    /// For signing in: it keeps nothing, and no agent can look into it.
    private: bool,
    /// The page that a sign-in began with. Those that it opens end with it.
    root: String,
    /// Size while it is out of sight.
    size: Cell<(u32, u32)>,
    question: Rc<RefCell<Option<Question>>>,
    /// Whether the user, or an agent, asked for the pages it is about to open, in their order.
    asked: Rc<RefCell<VecDeque<bool>>>,
}

/// An alert, confirm or prompt. The page stands still until the deferral is completed.
struct Question {
    args: ICoreWebView2ScriptDialogOpeningEventArgs,
    deferral: ICoreWebView2Deferral,
}

/// Answers what the page asks, if it asks anything.
fn answer(app: &AppHandle, id: &str, page: &Page, accept: bool, reply: Option<&str>) -> bool {
    let Some(Question { args, deferral }) = page.question.take() else {
        return false;
    };
    unsafe {
        if accept {
            if let Some(reply) = reply {
                let _ = args.SetResultText(&HSTRING::from(reply));
            }
            let _ = args.Accept();
        }
        let _ = deferral.Complete();
    }
    let closed = json!({ "method": "Page.javascriptDialogClosed", "params": {} });
    send(app, id, "cdp", closed);
    true
}

thread_local! {
    static PAGES: RefCell<HashMap<String, Rc<Page>>> = RefCell::default();
    static ENVIRONMENT: RefCell<Option<ICoreWebView2Environment>> = const { RefCell::new(None) };
    static POPUPS: Cell<u32> = const { Cell::new(0) };
}

fn text(err: impl std::fmt::Display) -> String {
    err.to_string()
}

async fn on_main<T: Send + 'static>(
    app: &AppHandle,
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (tx, rx) = oneshot::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(work());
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

fn read(get: impl FnOnce(*mut PWSTR) -> windows::core::Result<()>) -> String {
    let mut value = PWSTR::null();
    match get(&mut value) {
        Ok(()) => take_pwstr(value),
        Err(_) => String::new(),
    }
}

fn yes(get: impl FnOnce(*mut BOOL) -> windows::core::Result<()>) -> bool {
    let mut value = BOOL::default();
    get(&mut value).is_ok() && value.as_bool()
}

/// Tells the app where the page is. The address comes from the engine, never from the page.
fn send_state(app: &AppHandle, id: &str, web: &ICoreWebView2) {
    let state = unsafe {
        json!({
            "url": read(|v| web.Source(v)),
            "title": read(|v| web.DocumentTitle(v)),
            "canGoBack": yes(|v| web.CanGoBack(v)),
            "canGoForward": yes(|v| web.CanGoForward(v)),
        })
    };
    send(app, id, "state", state);
}

fn call(
    web: &ICoreWebView2,
    method: &str,
    params: &Value,
    done: impl FnOnce(Result<Value, String>) + 'static,
) -> Result<(), String> {
    let handler =
        CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |code, answer| {
            let answer: Value = serde_json::from_str(&answer).unwrap_or_default();
            done(match code {
                Ok(()) => Ok(answer),
                Err(err) => Err(answer
                    .get("message")
                    .and_then(Value::as_str)
                    .map_or_else(|| text(err), str::to_string)),
            });
            Ok(())
        }));
    unsafe {
        web.CallDevToolsProtocolMethod(
            &HSTRING::from(method),
            &HSTRING::from(params.to_string()),
            &handler,
        )
    }
    .map_err(text)
}

fn listen(
    web: &ICoreWebView2,
    method: &'static str,
    heard: impl Fn(Value) + 'static,
) -> Result<(), String> {
    unsafe {
        let receiver = web
            .GetDevToolsProtocolEventReceiver(&HSTRING::from(method))
            .map_err(text)?;
        let handler =
            DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    let params = read(|v| args.ParameterObjectAsJson(v));
                    heard(serde_json::from_str(&params).unwrap_or_default());
                }
                Ok(())
            }));
        receiver
            .add_DevToolsProtocolEventReceived(&handler, &mut 0)
            .map_err(text)
    }
}

/// The letter of a key, from its code: those of other keys are letters too when read as text.
fn letter(code: u32) -> Option<char> {
    let code = u8::try_from(code).ok()?;
    code.is_ascii_uppercase()
        .then(|| char::from(code.to_ascii_lowercase()))
}

/// Passes on what happens in the page.
fn watch(app: &AppHandle, id: &str, page: &Page) -> Result<(), String> {
    let web = page.view.webview();
    let place = || (app.clone(), id.to_string());

    let kept = if page.private { &[][..] } else { &KEPT_EVENTS[..] };
    for method in kept.iter().copied() {
        let logs = page.logs.clone();
        listen(&web, method, move |params| {
            logs.borrow_mut().record(method, &params)
        })?;
    }
    for method in SENT_EVENTS {
        let (app, id) = place();
        listen(&web, method, move |params| {
            send(
                &app,
                &id,
                "cdp",
                json!({ "method": method, "params": params }),
            );
        })?;
    }

    let watched = || -> windows::core::Result<()> {
        unsafe {
            let (app, id) = place();
            let source = SourceChangedEventHandler::create(Box::new(move |web, _| {
                web.iter().for_each(|web| send_state(&app, &id, web));
                Ok(())
            }));
            web.add_SourceChanged(&source, &mut 0)?;
            // The pane asks what alert, confirm and prompt ask, and an agent can answer too
            web.Settings()?.SetAreDefaultScriptDialogsEnabled(false)?;
            let (app, id) = place();
            let question = page.question.clone();
            let asks = ScriptDialogOpeningEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = COREWEBVIEW2_SCRIPT_DIALOG_KIND::default();
                args.Kind(&mut kind)?;
                let kind = match kind {
                    COREWEBVIEW2_SCRIPT_DIALOG_KIND_CONFIRM => "confirm",
                    COREWEBVIEW2_SCRIPT_DIALOG_KIND_PROMPT => "prompt",
                    COREWEBVIEW2_SCRIPT_DIALOG_KIND_BEFOREUNLOAD => "beforeunload",
                    _ => "alert",
                };
                let params = json!({
                    "type": kind,
                    "message": read(|v| args.Message(v)),
                    "defaultPrompt": read(|v| args.DefaultText(v)),
                });
                let deferral = args.GetDeferral()?;
                question.replace(Some(Question { args, deferral }));
                let opening = json!({ "method": "Page.javascriptDialogOpening", "params": params });
                send(&app, &id, "cdp", opening);
                Ok(())
            }));
            web.add_ScriptDialogOpening(&asks, &mut 0)?;
            let (app, id) = place();
            let history = HistoryChangedEventHandler::create(Box::new(move |web, _| {
                web.iter().for_each(|web| send_state(&app, &id, web));
                Ok(())
            }));
            web.add_HistoryChanged(&history, &mut 0)?;
            let (app, id) = place();
            let title = DocumentTitleChangedEventHandler::create(Box::new(move |web, _| {
                web.iter().for_each(|web| send_state(&app, &id, web));
                Ok(())
            }));
            web.add_DocumentTitleChanged(&title, &mut 0)?;

            let (app, id) = place();
            let logs = page.logs.clone();
            let private = page.private;
            // One that is broken off by another ends after that one has begun
            let latest = Rc::new(Cell::new(0));
            let current = latest.clone();
            let starting = NavigationStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let url = read(|v| args.Uri(v));
                // Its own pages, such as the one shown when a site cannot be reached, are fine
                if !is_page_address(&url) && !url.starts_with("chrome-error:") {
                    args.SetCancel(true)?;
                    if private {
                        // Some sign-ins end at an address that is meant for a program
                        send(&app, &id, "ends-at", url.into());
                    }
                    return Ok(());
                }
                if !yes(|v| args.IsRedirected(v)) {
                    logs.replace(Logs::default());
                }
                let mut number = 0;
                args.NavigationId(&mut number)?;
                current.set(number);
                send(&app, &id, "loading", json!({ "url": url }));
                Ok(())
            }));
            web.add_NavigationStarting(&starting, &mut 0)?;
            let (app, id) = place();
            let completed = NavigationCompletedEventHandler::create(Box::new(move |web, args| {
                let Some(args) = args else { return Ok(()) };
                let mut number = 0;
                args.NavigationId(&mut number)?;
                if number != latest.get() {
                    return Ok(());
                }
                let mut why = COREWEBVIEW2_WEB_ERROR_STATUS::default();
                args.WebErrorStatus(&mut why)?;
                // A page that says "not found" is a page too
                let mut answer = 0;
                if let Ok(args) = args.cast::<ICoreWebView2NavigationCompletedEventArgs2>() {
                    args.HttpStatusCode(&mut answer)?;
                }
                let ok = yes(|v| args.IsSuccess(v)) || answer >= 400;
                web.iter().for_each(|web| send_state(&app, &id, web));
                send(&app, &id, "loaded", json!({ "ok": ok, "status": why.0 }));
                Ok(())
            }));
            web.add_NavigationCompleted(&completed, &mut 0)?;

            // The browser asks whether the user wanted a new page, and leaves the answer to the app
            let asked = page.asked.clone();
            let opens = NewWindowRequestedEventHandler::create(Box::new(move |_, args| {
                let by_user = args.is_some_and(|args| yes(|v| args.IsUserInitiated(v)));
                asked.borrow_mut().push_back(by_user);
                Ok(())
            }));
            web.add_NewWindowRequested(&opens, &mut 0)?;
            // The user's downloads are shown by the browser itself
            let (app, id) = place();
            let agent = page.agent.clone();
            let loads = DownloadStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args.filter(|_| agent.get()) else {
                    return Ok(());
                };
                args.SetCancel(true)?;
                args.SetHandled(true)?;
                let what = args.DownloadOperation()?;
                send(&app, &id, "download-refused", read(|v| what.Uri(v)).into());
                Ok(())
            }));
            web.cast::<ICoreWebView2_4>()?
                .add_DownloadStarting(&loads, &mut 0)?;

            let (app, id) = place();
            let closed = WindowCloseRequestedEventHandler::create(Box::new(move |_, _| {
                send(&app, &id, "closed", Value::Null);
                Ok(())
            }));
            web.add_WindowCloseRequested(&closed, &mut 0)?;
            let (app, id) = place();
            let failed = ProcessFailedEventHandler::create(Box::new(move |_, args| {
                let mut what = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                if let Some(args) = args {
                    args.ProcessFailedKind(&mut what)?;
                }
                // Helpers of the browser restart by themselves
                if what == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
                    ENVIRONMENT.replace(None);
                    send(&app, &id, "crashed", json!({ "gone": true }));
                } else if what == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
                    // One that is only busy comes back, and nothing would say so
                    send(&app, &id, "crashed", json!({ "gone": false }));
                }
                Ok(())
            }));
            web.add_ProcessFailed(&failed, &mut 0)?;
            // Also changed by the keys and the wheel in the page
            let (app, id) = place();
            let zoomed = ZoomFactorChangedEventHandler::create(Box::new(move |controller, _| {
                let mut factor = 1.0;
                if let Some(controller) = controller {
                    controller.ZoomFactor(&mut factor)?;
                }
                send(&app, &id, "zoom", factor.into());
                Ok(())
            }));
            page.view
                .controller()
                .add_ZoomFactorChanged(&zoomed, &mut 0)?;
            if let Ok(web) = web.cast::<ICoreWebView2_15>() {
                let (app, id) = place();
                let icon = FaviconChangedEventHandler::create(Box::new(move |web, _| {
                    if let Some(web) = web.and_then(|w| w.cast::<ICoreWebView2_15>().ok()) {
                        send(&app, &id, "icon", read(|v| web.FaviconUri(v)).into());
                    }
                    Ok(())
                }));
                web.add_FaviconChanged(&icon, &mut 0)?;
            }

            let (app, id) = place();
            let keys = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut what = COREWEBVIEW2_KEY_EVENT_KIND::default();
                args.KeyEventKind(&mut what)?;
                let mut code = 0;
                args.VirtualKey(&mut code)?;
                let held = |key: u16| GetKeyState(key.into()) < 0;
                let (ctrl, shift) = (held(VK_CONTROL.0), held(VK_SHIFT.0));
                let Some(key) = letter(code) else { return Ok(()) };
                // The app's own shortcuts go on working while the page has the keyboard
                let ours = ctrl
                    && !held(VK_MENU.0)
                    && if shift {
                        "bo".contains(key)
                    } else {
                        "bijklntw".contains(key)
                    };
                if ours && what == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN {
                    args.SetHandled(true)?;
                    send(
                        &app,
                        &id,
                        "key",
                        json!({ "key": key.to_string(), "shift": shift }),
                    );
                }
                Ok(())
            }));
            page.view
                .controller()
                .add_AcceleratorKeyPressed(&keys, &mut 0)
        }
    };
    watched().map_err(text)?;

    // Runtime and Log are switched on when an agent asks: sites use them to tell bots apart,
    // and what was written before then is still reported
    call(&web, "Page.enable", &json!({}), |_| {})?;
    if page.private {
        return Ok(());
    }
    for (method, params) in [
        (
            "Network.enable",
            json!({ "maxTotalBufferSize": 4_000_000, "maxResourceBufferSize": 1_000_000 }),
        ),
    ] {
        call(&web, method, &params, |_| {})?;
    }
    Ok(())
}

fn rect(bounds: Option<Bounds>, (width, height): (u32, u32)) -> Rect {
    let at = bounds.unwrap_or(Bounds {
        x: OUT_OF_SIGHT,
        y: 0,
        width,
        height,
    });
    Rect {
        position: PhysicalPosition::new(at.x, at.y).into(),
        size: PhysicalSize::new(at.width.max(1), at.height.max(1)).into(),
    }
}

fn build(
    app: &AppHandle,
    id: &str,
    bounds: Option<Bounds>,
    by_agent: bool,
    private: Option<&str>,
) -> Result<Rc<Page>, String> {
    if PAGES.with_borrow(|pages| pages.len() >= MAX_PAGES) {
        return Err("Too many pages are open. Close some first.".to_string());
    }
    let window = app
        .get_webview_window("main")
        .ok_or("The window is closed.")?;
    let folder = app
        .path()
        .app_local_data_dir()
        .map_err(text)?
        .join("browser");
    let size = bounds.map_or((1280, 800), |b| (b.width, b.height));

    let make = |environment: Option<ICoreWebView2Environment>| {
        let mut context = WebContext::new(Some(folder.clone()));
        let (popup_app, popup_opener) = (app.clone(), id.to_string());
        let mut builder = WebViewBuilder::new_with_web_context(&mut context)
            .with_bounds(rect(bounds, size))
            .with_focused(false)
            .with_devtools(true)
            .with_hotkeys_zoom(true)
            .with_incognito(private.is_some())
            .with_new_window_req_handler(move |url, _| popup(&popup_app, &popup_opener, &url));
        if let Some(environment) = environment {
            builder = builder.with_environment(environment);
        }
        builder.build_as_child(&window)
    };
    let shared = ENVIRONMENT.with_borrow(Clone::clone);
    let view = match shared.map(|environment| make(Some(environment))) {
        Some(Ok(view)) => view,
        // Its browser may have quit
        _ => make(None).map_err(|err| format!("Could not open the browser: {err}"))?,
    };
    ENVIRONMENT.replace(Some(view.environment()));

    let page = Rc::new(Page {
        view,
        logs: Rc::default(),
        agent: Rc::new(Cell::new(by_agent)),
        private: private.is_some(),
        root: private.unwrap_or_default().to_string(),
        size: Cell::new(size),
        question: Rc::default(),
        asked: Rc::default(),
    });
    watch(app, id, &page)?;
    PAGES.with_borrow_mut(|pages| pages.insert(id.to_string(), page.clone()));
    Ok(page)
}

/// A page that another one opens becomes a page of the pane, and stays connected to it: sign-in
/// windows report back to the page they were opened from.
fn popup(app: &AppHandle, opener: &str, url: &str) -> NewWindowResponse {
    let Ok(from) = page(opener) else {
        return NewWindowResponse::Deny;
    };
    let asked = from.asked.borrow_mut().pop_front().unwrap_or(false);
    if !url.is_empty() && !is_page_address(url) {
        return NewWindowResponse::Deny;
    }
    if !asked {
        send(app, opener, "popup-blocked", url.into());
        return NewWindowResponse::Deny;
    }
    let number = POPUPS.get() + 1;
    POPUPS.set(number);
    let id = format!("popup-{number}");
    match build(app, &id, None, from.agent.get(), from.private.then_some(from.root.as_str())) {
        // Messages are handled while it is made, and the sign-in can end among them
        Ok(_) if from.private && page(&from.root).is_err() => {
            PAGES.with_borrow_mut(|pages| pages.remove(&id));
            NewWindowResponse::Deny
        }
        Ok(page) => {
            send(app, &id, "popup", json!({ "opener": opener, "url": url, "private": from.private }));
            NewWindowResponse::Create {
                webview: page.view.webview(),
            }
        }
        Err(_) => NewWindowResponse::Deny,
    }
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
    on_main(&app, move || {
        build(&handle, &id, bounds, by_agent, private.then_some(id.as_str()))?
            .view
            .load_url(&url)
            .map_err(text)
    })
    .await
}

pub async fn close(app: AppHandle, id: String) -> Result<(), String> {
    let asking = app.clone();
    on_main(&app, move || {
        let closed: Vec<_> = PAGES.with_borrow_mut(|pages| {
            pages.extract_if(|other, page| *other == id || (page.private && page.root == id)).collect()
        });
        for (id, page) in closed {
            answer(&asking, &id, &page, false, None);
        }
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
    on_main(&app, move || {
        let page = page(&id)?;
        if let Some(b) = bounds {
            page.size.set((b.width, b.height));
        }
        page.view
            .set_bounds(rect(bounds.filter(|_| !hidden), page.size.get()))
            .map_err(text)?;
        moved(&page);
        Ok(())
    })
    .await
}

/// A page has to be told that it is elsewhere on the screen, or its dropdowns open where it was.
fn moved(page: &Page) {
    let _ = unsafe { page.view.controller().NotifyParentWindowPositionChanged() };
}

pub fn window_moved() {
    let pages: Vec<_> = PAGES.with_borrow(|pages| pages.values().cloned().collect());
    pages.iter().for_each(|page| moved(page));
}

pub async fn go(app: AppHandle, id: String, url: String) -> Result<(), String> {
    if !is_page_address(&url) {
        return Err(format!("The browser cannot open {url}"));
    }
    let asking = app.clone();
    on_main(&app, move || {
        let page = page(&id)?;
        // It cannot go anywhere while it waits for an answer
        answer(&asking, &id, &page, false, None);
        page.view.load_url(&url).map_err(text)
    })
    .await
}

pub async fn step(app: AppHandle, id: String, action: String) -> Result<(), String> {
    let handle = app.clone();
    on_main(&app, move || {
        // Gives the keyboard back to the app
        if action == "leave" {
            let window = handle
                .get_webview_window("main")
                .ok_or("The window is closed.")?;
            return AsRef::<tauri::Webview>::as_ref(&window)
                .set_focus()
                .map_err(text);
        }
        let page = page(&id)?;
        // It cannot go anywhere while it waits for an answer
        if matches!(action.as_str(), "back" | "forward" | "reload") {
            answer(&handle, &id, &page, false, None);
        }
        let web = page.view.webview();
        unsafe {
            match action.as_str() {
                "back" => web.GoBack().map_err(text),
                "forward" => web.GoForward().map_err(text),
                "reload" => web.Reload().map_err(text),
                "stop" => web.Stop().map_err(text),
                "focus" => page.view.focus().map_err(text),
                "devtools" => web.OpenDevToolsWindow().map_err(text),
                _ => Err(format!("Unknown action {action}")),
            }
        }
    })
    .await
}

pub async fn zoom(app: AppHandle, id: String, factor: f64) -> Result<(), String> {
    on_main(&app, move || {
        let page = page(&id)?;
        page.view.zoom(factor.clamp(0.25, 5.0)).map_err(text)
    })
    .await
}

/// Notes whether an agent is at work in the page.
pub async fn agent(app: AppHandle, id: String, active: bool) -> Result<(), String> {
    on_main(&app, move || {
        page(&id)?.agent.set(active);
        Ok(())
    })
    .await
}

/// Runs a method of the DevTools protocol in the page.
pub async fn cdp(
    app: AppHandle,
    id: String,
    method: String,
    params: Value,
) -> Result<Value, String> {
    // The engine leaves its questions to the app, and with them this method
    if method == "Page.handleJavaScriptDialog" {
        let asking = app.clone();
        return on_main(&app, move || {
            let accept = params["accept"].as_bool().unwrap_or(false);
            let reply = params["promptText"].as_str();
            if answer(&asking, &id, &*page(&id)?, accept, reply) {
                Ok(json!({}))
            } else {
                Err("The page is not asking anything.".to_string())
            }
        })
        .await;
    }
    let (tx, rx) = oneshot::channel();
    let name = method.clone();
    on_main(&app, move || {
        let page = page(&id)?;
        // Somebody still has to answer what it asks
        if page.private && name != "Page.handleJavaScriptDialog" {
            return Err("This page is closed.".to_string());
        }
        call(&page.view.webview(), &name, &params, move |answer| {
            let _ = tx.send(answer);
        })
    })
    .await?;
    match tokio::time::timeout(ANSWER_WAIT, rx).await {
        Ok(answer) => answer.map_err(|_| "This page is closed.".to_string())?,
        Err(_) => Err(format!("The page did not answer ({method}).")),
    }
}

pub async fn logs(app: AppHandle, id: String) -> Result<Logs, String> {
    on_main(&app, move || Ok(page(&id)?.logs.borrow().clone())).await
}

/// Forgets sign-ins, cookies and everything else sites have stored.
pub async fn clear(app: AppHandle) -> Result<(), String> {
    let folder = app
        .path()
        .app_local_data_dir()
        .map_err(text)?
        .join("browser");
    on_main(&app, move || {
        let any = PAGES.with_borrow(|pages| pages.values().find(|p| !p.private).cloned());
        match any {
            Some(page) => page.view.clear_all_browsing_data().map_err(text),
            None if folder.exists() => {
                ENVIRONMENT.replace(None);
                std::fs::remove_dir_all(&folder)
                    .map_err(|err| format!("Could not clear it yet, try again in a moment: {err}"))
            }
            None => Ok(()),
        }
    })
    .await
}

pub fn close_all() {
    let pages = PAGES.take();
    drop(pages);
    ENVIRONMENT.replace(None);
}

#[cfg(test)]
mod tests {
    use super::letter;

    #[test]
    fn only_letter_keys_are_letters() {
        assert_eq!(letter(0x54), Some('t'));
        // F5, F8, plus and 9 of the number pad, whose codes read as text are "t", "w", "k", "i"
        for other in [0x74, 0x77, 0x6B, 0x69, 0x154] {
            assert_eq!(letter(other), None);
        }
    }
}
