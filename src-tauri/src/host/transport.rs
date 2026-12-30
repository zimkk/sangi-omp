//! Bounded, length-prefixed requests on an OS-local endpoint. The random
//! endpoint and its separate credential stay in the user's private profile.
use super::*;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(windows)]
use tokio::net::windows::named_pipe::{ClientOptions, ServerOptions};
use tokio::sync::OnceCell;
const MAX: usize = 96 * 1024 * 1024;
const FLAG: &str = "--sangi-workspace-host-v1";
fn random() -> io::Result<[u8; 32]> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes)
        .map_err(|_| io::Error::other("Cannot create workspace credential"))?;
    Ok(bytes)
}
fn lock(dir: &Path, name: &str) -> io::Result<File> {
    let file = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join(name))?;
    file.try_lock().map_err(io::Error::from)?;
    Ok(file)
}
fn endpoint(key: &[u8; 64]) -> String {
    let id: String = key[..32].iter().map(|n| format!("{n:02x}")).collect();
    if cfg!(windows) {
        format!(r"\\.\pipe\sangi-{id}")
    } else {
        format!("/tmp/sangi-{id}.sock")
    }
}
async fn write_frame<W: AsyncWrite + Unpin, T: Serialize>(
    out: &mut W,
    value: &T,
) -> io::Result<()> {
    let bytes = serde_json::to_vec(value)?;
    if bytes.len() > MAX {
        return Err(io::Error::other("Workspace frame too large"));
    }
    out.write_u32(bytes.len() as u32).await?;
    out.write_all(&bytes).await
}
async fn read_frame<R: AsyncRead + Unpin, T: serde::de::DeserializeOwned>(
    input: &mut R,
) -> io::Result<T> {
    let n = input.read_u32().await? as usize;
    if n > MAX {
        return Err(io::Error::other("Workspace frame too large"));
    }
    let mut buf = vec![0; n];
    input.read_exact(&mut buf).await?;
    Ok(serde_json::from_slice(&buf)?)
}
pub(super) async fn exchange(key: &[u8; 64], req: &Request) -> io::Result<Reply> {
    let address = endpoint(key);
    #[cfg(unix)]
    let mut conn = tokio::net::UnixStream::connect(address).await?;
    #[cfg(windows)]
    let mut conn = {
        let mut attempts = 0;
        loop {
            match ClientOptions::new().open(&address) {
                Ok(stream) => break stream,
                Err(e) if e.raw_os_error() == Some(231) && attempts < 200 => {
                    attempts += 1;
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
                Err(e) => return Err(e),
            }
        }
    };
    conn.write_all(&key[32..]).await?;
    write_frame(&mut conn, req).await?;
    read_frame(&mut conn).await
}

#[derive(Default)]
pub struct Client {
    connection: OnceCell<Connection>,
    /// The window has saved its state, or stopped everything.
    left: AtomicBool,
}
impl Client {
    /// Tells the worker that the desktop ends, unless the window already did. The system can end
    /// it without closing the window: Dock > Quit, logging out, shutting down.
    pub async fn leave(&self) {
        let Some(session) = self.connection.get().filter(|_| !self.left.load(Ordering::Relaxed))
        else {
            return;
        };
        // A worker of an older version does not know this and hangs up
        let _ = timeout(Duration::from_secs(2), exchange(&session.key, &Request::Leave)).await;
    }
}
struct Connection {
    key: [u8; 64],
    _lease: File,
}
impl Connection {
    async fn open(dir: PathBuf) -> io::Result<Self> {
        fs::create_dir_all(&dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&dir, fs::Permissions::from_mode(0o700))?;
        }
        // An installer may relaunch before the old process has fully exited.
        let mut attempts = 0;
        let lease = loop {
            match lock(&dir, "desktop.lock") {
                Ok(lease) => break lease,
                Err(_) if attempts < 40 => {
                    attempts += 1;
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
                Err(_) => {
                    return Err(io::Error::other(
                        "This workspace is already open. Return to the other Sangi window.",
                    ))
                }
            }
        };
        let mut started = None;
        if let Ok(guard) = lock(&dir, "host.lock") {
            let _ = fs::remove_file(dir.join("key"));
            let exe = std::env::current_exe()?;
            // Windows installers replace the installed file. Use a distinct
            // image name and directory, independent of the installer process.
            #[cfg(windows)]
            let exe = {
                let copy = dir.join("sangi-workspace.exe");
                if copy.exists() {
                    fs::remove_file(&copy)?;
                }
                fs::copy(exe, &copy)?;
                copy
            };
            let mut c = Command::new(exe);
            #[cfg(not(test))]
            {
                c.arg(FLAG);
                if crate::user_env::from_terminal() {
                    c.arg(crate::user_env::FROM_TERMINAL);
                }
            }
            #[cfg(test)]
            c.args(["--exact", "host::transport::tests::worker_process"])
                .env("SANGI_TEST_WORKER", &dir)
                .env("SHELL", "/bin/sh");
            c.current_dir(&dir)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                c.creation_flags(0x08000000);
            }
            #[cfg(unix)]
            {
                use std::os::unix::process::CommandExt;
                c.process_group(0);
            }
            drop(guard);
            started = Some(c.spawn()?);
        }
        for _ in 0..250 {
            if let Ok(bytes) = fs::read(dir.join("key")) {
                if let Ok(key) = bytes.try_into() {
                    if let Some(mut child) = started.take() {
                        std::thread::spawn(move || {
                            let _ = child.wait();
                        });
                    }
                    return Ok(Self { key, _lease: lease });
                }
            }
            if let Some(child) = started.as_mut() {
                if child.try_wait()?.is_some() {
                    break;
                }
            }
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
        Err(io::Error::other(
            "The background workspace did not start. Please reopen Sangi.",
        ))
    }
}

pub(super) fn workspace_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    let root = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    Ok(root.join(if cfg!(debug_assertions) {
        "workspace-dev-v1"
    } else {
        "workspace-v1"
    }))
}

#[tauri::command]
pub async fn workspace(
    app: tauri::AppHandle,
    client: tauri::State<'_, Client>,
    mut request: Request,
) -> Reply {
    if let Request::Start { options } = &mut request {
        crate::user_env::ready().await;
        options.user_env = Some(crate::user_env::to_share(crate::providers::env_names()));
    }
    let dir = workspace_dir(&app)?;
    let session = client
        .connection
        .get_or_try_init(|| Connection::open(dir))
        .await
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "macos")]
    if let Request::Checkpoint { working, .. } = &request {
        crate::mac::set_working(*working);
    }
    let reply = exchange(&session.key, &request)
        .await
        .map_err(|e| format!("Workspace connection lost: {e}"))?;
    if reply.is_ok() && matches!(request, Request::Detach { .. } | Request::StopAll) {
        client.left.store(true, Ordering::Relaxed);
    }
    reply
}

async fn serve(
    mut conn: impl AsyncRead + AsyncWrite + Unpin,
    key: [u8; 64],
    host: Arc<Host>,
) -> io::Result<()> {
    let req = timeout(Duration::from_secs(20), async {
        let mut secret = [0; 32];
        conn.read_exact(&mut secret).await?;
        if secret != key[32..] {
            return Err(io::Error::other("Unknown workspace client"));
        }
        read_frame::<_, Request>(&mut conn).await
    })
    .await??;
    let result = host.handle(req).await;
    write_frame(&mut conn, &result).await?;
    #[cfg(windows)]
    {
        // A named pipe discards unread data on disconnect. Wait for the
        // client to close its end after consuming the complete response.
        let _ = timeout(Duration::from_secs(10), conn.read_u8()).await;
    }
    Ok(())
}

async fn listen(dir: PathBuf) -> io::Result<()> {
    let _owner = lock(&dir, "host.lock")?;
    let mut key = [0; 64];
    key[..32].copy_from_slice(&random()?);
    key[32..].copy_from_slice(&random()?);
    let address = endpoint(&key);
    #[cfg(unix)]
    let listener = tokio::net::UnixListener::bind(&address)?;
    #[cfg(windows)]
    let mut listener = ServerOptions::new()
        .first_pipe_instance(true)
        .reject_remote_clients(true)
        .create(&address)?;
    let host = Arc::new(Host::default());
    #[cfg(test)]
    let _test_deadline = tokio::spawn(async {
        tokio::time::sleep(Duration::from_secs(50)).await;
        std::process::exit(1);
    });
    let old = dir.join("key");
    let _ = fs::remove_file(&old);
    let mut file = File::create_new(&old)?;
    std::io::Write::write_all(&mut file, &key)?;
    drop(file);
    let mut tick = tokio::time::interval(Duration::from_secs(5));
    loop {
        #[cfg(unix)]
        let incoming = listener.accept();
        #[cfg(windows)]
        let incoming = listener.connect();
        tokio::select! {
            _=tick.tick()=>{
                let overdue=host.clone();
                tokio::spawn(async move{overdue.approve_overdue().await});
                if let Ok(idle)=lock(&dir,"desktop.lock"){
                    // Not while something starts or stops
                    if let Ok(guard)=host.lifecycle.clone().try_lock_owned(){
                        if host.omp.list_running().await.is_empty() && host.terminals.is_empty(){
                            let _=fs::remove_file(&old);
                            #[cfg(unix)]
                            let _=fs::remove_file(&address);
                            break;
                        }
                        // The desktop crashed or was killed. A new one waits for the guard to attach.
                        drop(idle);
                        let host=host.clone();
                        tokio::spawn(async move{host.leave(guard).await});
                    }
                }
            }
            result=incoming=>{
                #[cfg(unix)]
                let conn=result?.0;
                #[cfg(windows)]
                let conn={
                    result?;
                    let next=ServerOptions::new().reject_remote_clients(true).create(&address)?;
                    std::mem::replace(&mut listener,next)
                };
                tokio::spawn(serve(conn,key,host.clone()));
            }
        }
    }
    Ok(())
}
pub fn run_worker() -> bool {
    if std::env::args_os().nth(1).as_deref() != Some(std::ffi::OsStr::new(FLAG)) {
        return false;
    }
    let dir = std::env::current_dir().expect("workspace folder");
    if !matches!(
        dir.file_name().and_then(|s| s.to_str()),
        Some("workspace-v1" | "workspace-dev-v1")
    ) || !dir.join("desktop.lock").is_file()
    {
        return true;
    }
    crate::session_files::keep_fresh();
    crate::user_env::start();
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(3)
        .enable_all()
        .build()
        .unwrap();
    if let Err(e) = rt.block_on(listen(dir)) {
        eprintln!("Workspace stopped: {e}");
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    // Run the real server loop in a child test image, with no desktop or
    // profile access. The parent deliberately drops and reopens its lease.
    #[tokio::test(flavor = "multi_thread", worker_threads = 3)]
    async fn worker_process() {
        if let Some(dir) = std::env::var_os("SANGI_TEST_WORKER") {
            listen(dir.into()).await.unwrap();
        }
    }
    async fn call(client: &Connection, request: Value) -> Value {
        let req: Request = serde_json::from_value(request).unwrap();
        timeout(Duration::from_secs(16), exchange(&client.key, &req))
            .await
            .unwrap()
            .unwrap()
            .unwrap()
    }
    async fn check_roundtrip(live: bool) {
        let root = std::env::temp_dir().join(format!(
            "sangi-keep-{}-{}",
            std::process::id(),
            u64::from_le_bytes(random().unwrap()[..8].try_into().unwrap())
        ));
        let dir = root.join("workspace-dev-v1");
        let first = Connection::open(dir.clone()).await.unwrap();
        assert!(lock(&dir, "desktop.lock").is_err());
        let before = call(&first, json!({"op":"attach"})).await;
        assert!(before["snapshot"].is_null());
        let mut wrong = first.key;
        wrong[40] ^= 1;
        assert!(exchange(&wrong, &Request::Attach).await.is_err());
        let id = "sangi-term-continuity.0";
        let spawn = json!({"op":"shell","ptyId":id,"cols":100,"rows":25,"cwd":root});
        assert_eq!(call(&first, spawn.clone()).await, true);
        // Like xterm, answer the initial ConPTY cursor position query.
        #[cfg(windows)]
        {
            let opening = call(&first, json!({"op":"read","after":0})).await;
            if opening["events"]
                .as_array()
                .unwrap()
                .iter()
                .any(|e| e[2]["data"].as_str().is_some_and(|s| s.contains("\x1b[6n")))
            {
                call(&first, json!({"op":"write","ptyId":id,"data":"\x1b[1;1R"})).await;
            }
        }
        #[cfg(windows)]
        let command="$stamp = 254*13; Start-Sleep -Milliseconds 500; Set-Content -Path progress.txt -Value $PID -NoNewline\r";
        #[cfg(unix)]
        let command = "stamp=$((254*13)); sleep 0.5; echo $$ > progress.txt\n";
        let mut cursor = 0;
        if live {
            let bin =
                crate::omp::resolve_omp_binary(None).expect("OMP required for this opt-in test");
            for instance in ["lead", "review"] {
                call(&first,json!({"op":"start","options":{"instanceId":instance,"cwd":root,"ompPath":bin,
                    "noLsp":true,"offline":true,"approvalMode":"always-ask",
                    "extraEnv":{"ANTHROPIC_API_KEY":"sk-ant-offline-test","OMP_AGENT_DIR":dir,"PI_CODING_AGENT_DIR":dir,"HOME":root,"USERPROFILE":root}}})).await;
            }
            let mut ready = std::collections::HashSet::new();
            let until = tokio::time::Instant::now() + Duration::from_secs(15);
            while ready.len() < 2 && tokio::time::Instant::now() < until {
                let batch = call(&first, json!({"op":"read","after":cursor})).await;
                for event in batch["events"].as_array().unwrap() {
                    cursor = event[0].as_u64().unwrap();
                    if event[2]["event"]["type"] == "ready" {
                        ready.insert(event[2]["instanceId"].as_str().unwrap().to_owned());
                    }
                }
            }
            assert_eq!(ready.len(), 2);
            for instance in ["lead", "review"] {
                let script=format!("node -e \"setTimeout(()=>require('fs').writeFileSync('{instance}.txt','done'),900)\"");
                call(&first,json!({"op":"send","instanceId":instance,"payload":{"type":"bash","id":"work","command":script}})).await;
            }
        }
        call(&first, json!({"op":"write","ptyId":id,"data":command})).await;
        let snapshot = json!({"cursor":cursor,"tabs":[{"id":"lead","permissionMode":"ask","flow":{"title":"QA"}}]});
        call(&first, json!({"op":"detach","snapshot":snapshot})).await;
        if live {
            assert!(!root.join("lead.txt").exists() && !root.join("review.txt").exists());
        }
        let old_key = first.key;
        drop(first);
        for _ in 0..100 {
            if root.join("progress.txt").is_file()
                && (!live || (root.join("lead.txt").is_file() && root.join("review.txt").is_file()))
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        let pid = fs::read_to_string(root.join("progress.txt")).unwrap_or_default();
        let completed = ["lead.txt", "review.txt"]
            .iter()
            .all(|name| fs::read_to_string(root.join(name)).is_ok_and(|s| s == "done"));
        let second = Connection::open(dir.clone()).await.unwrap();
        assert!(second.key == old_key);
        let state = call(&second, json!({"op":"attach"})).await;
        assert_eq!(state["snapshot"], snapshot);
        if pid.is_empty() {
            call(&second, json!({"op":"stopAll"})).await;
            panic!("No marker. Scratch terminal: {:?}", state["tails"][id]);
        }
        assert_eq!(call(&second, spawn).await, false);
        #[cfg(windows)]
        let command = "Write-Output (('{0}:{1}' -f $PID,$stamp))\r";
        #[cfg(unix)]
        let command = "echo $$:$stamp\n";
        call(&second, json!({"op":"write","ptyId":id,"data":command})).await;
        if live {
            assert_eq!(state["running"].as_array().unwrap().len(), 2);
            for instance in ["lead", "review"] {
                call(&second,json!({"op":"send","instanceId":instance,"payload":{"type":"get_state","id":"verify"}})).await;
            }
        }
        let mut output = state["tails"][id].as_str().unwrap().to_owned();
        let mut replies = std::collections::HashSet::new();
        let marker = format!("{}:3302", pid.trim());
        let deadline = tokio::time::Instant::now() + Duration::from_secs(16);
        while tokio::time::Instant::now() < deadline {
            let batch = call(&second, json!({"op":"read","after":cursor})).await;
            for e in batch["events"].as_array().unwrap() {
                cursor = e[0].as_u64().unwrap();
                if e[1] == "pty-data" && cursor > state["seq"].as_u64().unwrap() {
                    output.push_str(e[2]["data"].as_str().unwrap());
                }
                if e[2]["event"]["id"] == "verify" && e[2]["event"]["success"] == true {
                    replies.insert(e[2]["instanceId"].as_str().unwrap().to_owned());
                }
            }
            if output.contains(&marker) && (!live || replies.len() == 2) {
                break;
            }
        }
        call(&second, json!({"op":"stopAll"})).await;
        let empty = call(&second, json!({"op":"attach"})).await;
        assert_eq!(empty["tails"], json!({}));
        assert_eq!(empty["running"], json!([]));
        drop(second);
        for _ in 0..80 {
            if !dir.join("key").exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(!dir.join("key").exists());
        // Give Windows time to release mapped worker and engine libraries.
        for _ in 0..200 {
            tokio::time::sleep(Duration::from_millis(200)).await;
            if fs::remove_dir_all(&root).is_ok() {
                break;
            }
        }
        assert!(
            !root.exists(),
            "scratch profile still open: {}",
            root.display()
        );
        assert!(
            output.contains(&marker),
            "PTY did not retain the shell PID and variable"
        );
        if live {
            assert_eq!(replies.len(), 2);
            assert!(
                completed,
                "both engines must finish their commands while detached"
            );
        }
    }
    /// The system ends the desktop without the window having said anything.
    #[tokio::test]
    async fn a_checkpoint_stands_in_for_a_window_that_ended() {
        let root = std::env::temp_dir().join(format!(
            "sangi-leave-{}-{}",
            std::process::id(),
            u64::from_le_bytes(random().unwrap()[..8].try_into().unwrap())
        ));
        let dir = root.join("workspace-dev-v1");
        let first = Connection::open(dir.clone()).await.unwrap();
        call(&first, json!({"op":"attach"})).await;
        let shell = json!({"op":"shell","ptyId":"sangi-term-left.0","cols":80,"rows":25,"cwd":root});
        assert_eq!(call(&first, shell).await, true);
        let tab = json!({"id":"lead","permissionMode":"yolo"});
        let save = |cursor: u64, tabs: Value, busy: bool| {
            json!({"op":"checkpoint","snapshot":{"cursor":cursor,"tabs":tabs},"busy":busy,"working":false})
        };
        call(&first, save(0, json!([tab]), true)).await;
        call(&first, save(0, json!(["lead"]), true)).await;
        call(&first, json!({"op":"leave"})).await;
        call(&first, save(9, json!([]), false)).await;
        drop(first);

        let second = Connection::open(dir.clone()).await.unwrap();
        let state = call(&second, json!({"op":"attach"})).await;
        assert_eq!(state["snapshot"], json!({"cursor":0,"tabs":[tab]}));
        assert!(state["folders"]["sangi-term-left.0"].is_string());
        // The page is loaded again while the desktop goes on
        call(&second, save(0, json!([{"id":"other"}]), true)).await;
        let state = call(&second, json!({"op":"attach"})).await;
        assert_eq!(state["snapshot"]["tabs"], json!([{"id":"other"}]));

        // Killed with nothing going on: the worker ends its idle programs and itself
        call(&second, save(0, json!(["other"]), false)).await;
        drop(second);
        for _ in 0..200 {
            if !dir.join("key").exists() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(!dir.join("key").exists());
        // Give Windows time to release the files of the worker and its shell.
        for _ in 0..200 {
            tokio::time::sleep(Duration::from_millis(200)).await;
            if fs::remove_dir_all(&root).is_ok() {
                break;
            }
        }
        assert!(!root.exists());
    }
    #[tokio::test]
    async fn shell_survives_reconnect() {
        check_roundtrip(false).await;
    }
    #[tokio::test]
    #[ignore = "requires a local OMP binary, uses an isolated offline profile"]
    async fn two_engines_and_shell() {
        check_roundtrip(true).await;
    }
}
