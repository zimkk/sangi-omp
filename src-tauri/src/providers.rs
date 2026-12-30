//! The model providers: all that the engine knows, what of them is connected, and what on this
//! computer could be. The engine keeps every key and sign-in in its own store. Of what is found
//! here only names are told, never values.

use crate::models_file;
use crate::omp::resolve_omp_binary;
use crate::{omp_dirs, user_env};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::process::{Output, Stdio};
use std::sync::OnceLock;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::process::Command;

/// Google allows this sign-in in its own program only.
pub const NOT_OFFERED: &str = "antigravity-cli";

/// Written by `scripts/gen-providers.mjs`. The interface reads the same file.
const CATALOG: &str = include_str!("../../src/lib/providerCatalog.json");

#[derive(Deserialize)]
struct Catalog {
    providers: Vec<KnownProvider>,
}

#[derive(Deserialize)]
struct KnownProvider {
    name: String,
    #[serde(default)]
    env: Vec<String>,
    #[serde(default)]
    also: Vec<String>,
    methods: Vec<Method>,
}

#[derive(Deserialize)]
struct Method {
    id: String,
    kind: String,
    prompt: Option<String>,
}

fn catalog() -> &'static [KnownProvider] {
    static KNOWN: OnceLock<Catalog> = OnceLock::new();
    &KNOWN.get_or_init(|| serde_json::from_str(CATALOG).expect("the list of providers")).providers
}

/// The variables that hold a key or an address of a provider.
pub fn env_names() -> impl Iterator<Item = &'static str> {
    catalog().iter().flat_map(|p| p.env.iter().chain(&p.also)).map(String::as_str)
}

/// How sessions are set up, so that what is asked here gets the same answer.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Setup {
    pub omp_path: Option<String>,
    pub profile: Option<String>,
    pub extra_env: HashMap<String, String>,
    pub cwd: Option<String>,
}

impl Setup {
    fn profile(&self) -> Option<&str> {
        self.profile.as_deref().map(str::trim).filter(|p| !p.is_empty())
    }

    pub fn binary(&self) -> Result<PathBuf, String> {
        resolve_omp_binary(self.omp_path.as_deref())
            .ok_or_else(|| "Sangi's engine was not found. Install it, or set where it is, in Settings under Engine.".to_string())
    }

    /// The profile counts only in front of what the engine is asked to do.
    pub fn args(&self, asked: &[&str]) -> Vec<String> {
        let profile = self.profile().map(|p| ["--profile", p]);
        profile.iter().flatten().chain(asked).map(|a| a.to_string()).collect()
    }

    pub fn env(&self) -> impl Iterator<Item = (&str, &String)> {
        self.extra_env.iter().map(|(k, v)| (k.trim(), v)).filter(|(k, _)| !k.is_empty())
    }

    fn var(&self, name: &str) -> Option<String> {
        let own = self.env().find(|(k, _)| *k == name).map(|(_, v)| v.clone());
        own.or_else(|| user_env::get(name)?.into_string().ok()).filter(|v| !v.trim().is_empty())
    }

    /// The engine can keep accounts on another computer. A sign-in here would then change nothing.
    pub async fn keeps_accounts_here(&self) -> Result<(), String> {
        let elsewhere = Err("Your accounts are kept on another computer. Sign in there.".to_string());
        if self.var("OMP_AUTH_BROKER_URL").is_some() {
            return elsewhere;
        }
        // Hardly anyone does, so the engine is only asked when a file speaks of it
        let own = self.models_file()?.with_file_name("config.yml");
        let project = self.cwd.as_ref().map(|cwd| Path::new(cwd).join(".omp").join("config.yml"));
        let named = |file: PathBuf| std::fs::read_to_string(file).is_ok_and(|text| text.contains("broker"));
        if !named(own) && !project.is_some_and(named) {
            return Ok(());
        }
        let printed = self.ask(&["config", "get", "auth.broker.url", "--json"], QUICK).await?;
        let answer: Value = serde_json::from_str(json_in(&printed)).map_err(|e| e.to_string())?;
        if answer["value"].as_str().is_some_and(|url| !url.trim().is_empty()) { elsewhere } else { Ok(()) }
    }

    pub fn command(&self, asked: &[&str]) -> Result<Command, String> {
        let mut cmd = Command::new(self.binary()?);
        cmd.args(self.args(asked));
        user_env::apply(&mut cmd);
        cmd.envs(self.env()).env("NO_COLOR", "1");
        if let Some(cwd) = self.cwd.as_deref().filter(|cwd| Path::new(cwd).is_dir()) {
            cmd.current_dir(cwd);
        }
        quiet(&mut cmd);
        Ok(cmd)
    }

    async fn ask(&self, asked: &[&str], patience: Duration) -> Result<String, String> {
        Ok(self.ask_all(asked, patience).await?.0)
    }

    /// The answer, and what the engine has to say besides it.
    async fn ask_all(&self, asked: &[&str], patience: Duration) -> Result<(String, String), String> {
        let output = finish(self.command(asked)?, patience).await?;
        if !output.status.success() {
            return Err(reason(&output));
        }
        let text = |printed: &[u8]| String::from_utf8_lossy(printed).to_string();
        Ok((text(&output.stdout), text(&output.stderr)))
    }

    fn models_file(&self) -> Result<PathBuf, String> {
        let dir = omp_dirs::agent_with(self.profile(), |name| self.var(name)).ok_or("Your home folder was not found.")?;
        Ok(dir.join("models.yml"))
    }
}

fn quiet(cmd: &mut Command) {
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

async fn finish(mut cmd: Command, patience: Duration) -> Result<Output, String> {
    tokio::time::timeout(patience, cmd.output())
        .await
        .map_err(|_| "Sangi's engine did not answer in time.".to_string())?
        .map_err(|e| format!("Sangi's engine could not start: {e}"))
}

/// The line of the output that says what went wrong, without the code a crash prints around it.
fn reason(output: &Output) -> String {
    let printed = [&output.stderr, &output.stdout].map(|s| String::from_utf8_lossy(s).to_string());
    let lines: Vec<&str> = printed.iter().flat_map(|p| p.lines()).map(str::trim).collect();
    let error = lines.iter().find_map(|line| {
        let (kind, rest) = line.split_once(": ")?;
        (kind.eq_ignore_ascii_case("error") || (kind.ends_with("Error") && !kind.contains(' '))).then_some(rest)
    });
    let last = || lines.iter().rfind(|l| !l.is_empty()).copied();
    let found: String = error.or_else(last).unwrap_or("It ended without saying why.").chars().take(300).collect();
    found
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Offered {
    id: String,
    name: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Connected {
    provider: String,
    count: usize,
    selector: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Server {
    id: &'static str,
    address: String,
    models: usize,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderScan {
    engine_found: bool,
    /// Why what the engine knows is missing, or a part of it.
    error: Option<String>,
    /// All that it can sign in to.
    offered: Vec<Offered>,
    /// Those it has models of right now.
    models: Vec<Connected>,
    /// Names of the variables for providers that are set.
    variables: Vec<String>,
    /// Programs on this computer that have to do with providers.
    programs: Vec<&'static str>,
    /// Providers that another program here is signed in to.
    signed_in: Vec<&'static str>,
    /// Providers that OpenCode is connected to, by its own names.
    open_code: Vec<String>,
    /// Local servers that answer.
    servers: Vec<Server>,
    /// Servers the user has added.
    added: Vec<String>,
    /// Providers the engine is told not to use, even when it has a sign-in for them.
    switched_off: Vec<String>,
}

pub fn find_cli_on_path(bin_base: &str) -> Option<String> {
    // npm installs CLIs on Windows as .cmd files
    let extensions: &[&str] = if cfg!(windows) { &[".exe", ".cmd", ".bat"] } else { &[""] };
    let search_path = user_env::search_path();
    std::env::split_paths(&search_path)
        .flat_map(|dir| extensions.iter().map(move |ext| dir.join(format!("{bin_base}{ext}"))))
        .find(|candidate| candidate.is_file())
        .map(|found| found.to_string_lossy().to_string())
}

fn read_offered(printed: &str) -> Vec<Offered> {
    let listed: Value = serde_json::from_str(json_in(printed)).unwrap_or_default();
    let text = |v: &Value| v.as_str().map(str::to_string);
    listed
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| Some(Offered { id: text(&p["id"])?, name: text(&p["name"]).or(text(&p["id"]))? }))
        .filter(|p| p.id != NOT_OFFERED)
        .collect()
}

fn read_models(printed: &str) -> Option<Vec<Connected>> {
    let listed: Value = serde_json::from_str(json_in(printed)).ok()?;
    let mut found: BTreeMap<String, Connected> = BTreeMap::new();
    for model in listed["models"].as_array()? {
        let (Some(provider), Some(id)) = (model["provider"].as_str(), model["id"].as_str()) else {
            continue;
        };
        found
            .entry(provider.to_string())
            .or_insert_with(|| Connected {
                provider: provider.to_string(),
                count: 0,
                selector: model["selector"].as_str().map_or_else(|| format!("{provider}/{id}"), str::to_string),
            })
            .count += 1;
    }
    Some(found.into_values().collect())
}

/// Notices can come before the answer.
fn json_in(printed: &str) -> &str {
    let text = printed.trim();
    let begins = |line: &&str| line.starts_with(['{', '[']);
    match text.lines().find(begins) {
        Some(line) => &text[line.as_ptr() as usize - text.as_ptr() as usize..],
        None => text,
    }
}

const QUICK: Duration = Duration::from_secs(45);
/// Asks every connected provider and server what it has now.
const THOROUGH: Duration = Duration::from_secs(90);

/// The models there are, and what is wrong with the user's models.yml.
async fn models(setup: &Setup) -> Result<(Vec<Connected>, Option<String>), String> {
    let (printed, notices) = setup.ask_all(&["models", "--json", "--no-extensions"], QUICK).await?;
    let listed = read_models(&printed).ok_or("Sangi's engine gave an answer that could not be read.")?;
    Ok((listed, mistake_in_models_file(&notices)))
}

/// Gives back what the engine says about the servers that did not answer it.
async fn refresh_models(setup: &Setup) -> Result<String, String> {
    setup.ask_all(&["models", "refresh", "--no-extensions"], THOROUGH).await.map(|(_, notices)| notices)
}

/// The engine goes on without the servers of a file it cannot read, and says so only in passing.
fn mistake_in_models_file(notices: &str) -> Option<String> {
    let (_, after) = notices.split_once("models.yml validation failed")?;
    let why = after.lines().skip(1).map(str::trim).filter(|l| !l.is_empty()).collect::<Vec<_>>().join(" ");
    let why: String = why.chars().take(300).collect();
    Some(format!("There is a mistake in your models.yml, so servers in it are left out. {why}"))
}

/// Why a server did not list its models. The engine goes by what it remembers of it then.
fn no_answer_from(id: &str, notices: &str) -> Option<String> {
    let start = format!("Warning: {id} model discovery failed (");
    let rest = notices.lines().find_map(|line| line.trim().strip_prefix(&start))?;
    Some(rest.split_once("): ")?.1.to_string())
}

/// Looks for everything there is. `fresh` also asks the user's shell and every provider again.
pub async fn scan(setup: Setup, fresh: bool) -> ProviderScan {
    if fresh {
        user_env::refresh().await;
    } else {
        user_env::ready().await;
    }
    let found = setup.binary().is_ok();
    let listing = async {
        if fresh && found {
            let _ = refresh_models(&setup).await;
        }
        models(&setup).await
    };
    // Engines before 19.8.12 refuse `--no-extensions` here
    let offering = setup.ask(&["auth-broker", "list", "--json"], QUICK);
    let (mut listed, offered, servers, open_code, off) =
        tokio::join!(listing, offering, local_servers(&setup), open_code_providers(), switched_off(&setup));
    // The engine remembers what a local server had, or that it did not run
    let unknown = |list: &[Connected]| {
        servers.iter().any(|s| s.models > 0 && s.id != "vllm" && !list.iter().any(|m| m.provider == s.id))
    };
    if !fresh && listed.as_ref().is_ok_and(|(list, _)| unknown(list)) && refresh_models(&setup).await.is_ok() {
        listed = models(&setup).await;
    }
    let mut variables: Vec<String> =
        env_names().filter(|name| setup.var(name).is_some()).map(str::to_string).collect();
    variables.sort();
    variables.dedup();
    let yml = setup.models_file().and_then(|path| models_file::read(&path)).unwrap_or_default();
    let (listed, error) = listed
        .unwrap_or_else(|why| (Vec::new(), Some(format!("Sangi could not read which providers are connected. {why}"))));
    ProviderScan {
        engine_found: found,
        error: error.filter(|_| found),
        offered: offered.map(|printed| read_offered(&printed)).unwrap_or_default(),
        added: models_file::ids(&yml),
        models: listed.into_iter().filter(|m| m.provider != NOT_OFFERED).collect(),
        variables,
        programs: ["claude", "codex", "gemini", "opencode", "ollama", "lms"]
            .into_iter()
            .filter(|name| find_cli_on_path(name).is_some())
            .collect(),
        signed_in: signed_in_elsewhere(),
        open_code,
        servers,
        switched_off: off.unwrap_or_default(),
    }
}

async fn switched_off(setup: &Setup) -> Result<Vec<String>, String> {
    let printed = setup.ask(&["config", "get", "disabledProviders", "--json"], QUICK).await?;
    let answer: Value = serde_json::from_str(json_in(&printed)).map_err(|e| e.to_string())?;
    let ids = answer["value"].as_array().into_iter().flatten();
    Ok(ids.filter_map(|id| id.as_str().map(str::to_string)).collect())
}

/// Lets the engine use a provider again. Without this, a new sign-in would change nothing.
pub async fn switch_on(setup: Setup, id: String) -> Result<(), String> {
    // In a project the engine answers with the list of the project, which is not the one it saves
    let folder = setup.models_file()?.parent().map(|dir| dir.to_string_lossy().to_string());
    let everywhere = Setup { cwd: folder, ..setup.clone() };
    let mut off = switched_off(&everywhere).await?;
    if off.contains(&id) {
        off.retain(|other| *other != id);
        everywhere.ask(&["config", "set", "disabledProviders", &json!(off).to_string()], QUICK).await?;
    }
    if switched_off(&setup).await?.contains(&id) {
        return Err("The settings of this project keep this provider switched off. Take it out of disabledProviders in the project's .omp/config.yml.".to_string());
    }
    Ok(())
}

/// Files that a program writes when the user signs in. Whether they are there is all that is asked.
fn signed_in_elsewhere() -> Vec<&'static str> {
    let Some(home) = dirs::home_dir() else { return Vec::new() };
    let dir = |var: &str, usual: &str| user_env::get(var).map_or_else(|| home.join(usual), PathBuf::from);
    let config = dir("XDG_CONFIG_HOME", ".config");
    let copilot = [Some(config), dirs::data_local_dir().filter(|_| cfg!(windows))]
        .into_iter()
        .flatten()
        .map(|dir| dir.join("github-copilot"))
        .flat_map(|dir| [dir.join("apps.json"), dir.join("hosts.json")])
        .any(|file| file.is_file());
    [
        ("anthropic", dir("CLAUDE_CONFIG_DIR", ".claude").join(".credentials.json").is_file()),
        ("openai-codex", dir("CODEX_HOME", ".codex").join("auth.json").is_file()),
        ("google-ai-ultra", home.join(".gemini").join("oauth_creds.json").is_file()),
        ("github-copilot", copilot),
    ]
    .into_iter()
    .filter_map(|(id, found)| found.then_some(id))
    .collect()
}

/// OpenCode says itself what it is connected to, without the keys.
async fn open_code_providers() -> Vec<String> {
    let Some(program) = find_cli_on_path("opencode") else { return Vec::new() };
    let mut cmd = Command::new(program);
    cmd.args(["auth", "list", "--format", "json"]);
    user_env::apply(&mut cmd);
    quiet(&mut cmd);
    let asked = finish(cmd, Duration::from_secs(8)).await.ok().filter(|out| out.status.success());
    let told = asked.and_then(|out| read_open_code(&String::from_utf8_lossy(&out.stdout)));
    told.unwrap_or_else(|| {
        // Older versions keep them in a file by provider. Only the names are taken from it.
        let data = user_env::get("XDG_DATA_HOME").map(PathBuf::from);
        let data = data.or_else(|| Some(dirs::home_dir()?.join(".local").join("share")));
        let file = data.map(|dir| dir.join("opencode").join("auth.json"));
        let text = file.and_then(|file| std::fs::read_to_string(file).ok()).unwrap_or_default();
        let stored: HashMap<String, serde::de::IgnoredAny> = serde_json::from_str(&text).unwrap_or_default();
        stored.into_keys().collect()
    })
}

fn read_open_code(printed: &str) -> Option<Vec<String>> {
    let listed: Value = serde_json::from_str(json_in(printed)).ok()?;
    let connected = |p: &&Value| p["connections"].as_array().is_none_or(|all| !all.is_empty());
    Some(
        listed
            .as_array()?
            .iter()
            .filter(connected)
            .filter_map(|p| p["id"].as_str().map(str::to_string))
            .collect(),
    )
}

// ---- Servers on this computer ------------------------------------------------------------------

/// Where a server is, as its variable or its usual port has it.
fn server_address(set: Option<String>, port: u16) -> (String, u16) {
    let Some(set) = set else { return ("127.0.0.1".to_string(), port) };
    let (scheme, rest) = set.trim().split_once("://").unwrap_or(("", set.trim()));
    let host = rest.split('/').next().unwrap_or_default();
    let (name, given) = match host.rsplit_once(':') {
        Some((name, digits)) if digits.parse::<u16>().is_ok() => (name, digits.parse().ok()),
        _ => (host, None),
    };
    // What a server listens on is not always what one can ask
    let name = if ["", "0.0.0.0", "[::]", "::"].contains(&name) { "127.0.0.1" } else { name };
    let usual = match scheme {
        "http" => 80,
        "https" => 443,
        _ => port,
    };
    (name.to_string(), given.unwrap_or(usual))
}

async fn local_servers(setup: &Setup) -> Vec<Server> {
    let set = |names: &[&str]| names.iter().find_map(|name| setup.var(name));
    let ollama = server_address(set(&["OLLAMA_BASE_URL", "OLLAMA_HOST"]), 11434);
    let lm_studio = server_address(set(&["LM_STUDIO_BASE_URL"]), 1234);
    let llama = server_address(set(&["LLAMA_CPP_BASE_URL"]), 8080);
    let ask = |id, (host, port): (String, u16), path| async move {
        let answer = http_get_json(&host, port, path).await?;
        let list = answer.get("models").or_else(|| answer.get("data"))?.as_array()?;
        Some(Server { id, address: format!("{host}:{port}"), models: list.len() })
    };
    let (a, b, c, d) = tokio::join!(
        ask("ollama", ollama, "/api/tags"),
        ask("lm-studio", lm_studio, "/v1/models"),
        ask("llama.cpp", llama, "/v1/models"),
        ask("vllm", ("127.0.0.1".to_string(), 8000), "/v1/models"),
    );
    [a, b, c, d].into_iter().flatten().collect()
}

async fn http_get_json(host: &str, port: u16, path: &str) -> Option<Value> {
    let connecting = TcpStream::connect((host, port));
    let mut stream = tokio::time::timeout(Duration::from_millis(650), connecting).await.ok()?.ok()?;
    let request = format!(
        "GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\nConnection: close\r\nAccept: application/json\r\n\r\n"
    );
    stream.write_all(request.as_bytes()).await.ok()?;
    let mut raw = Vec::new();
    let _ = tokio::time::timeout(Duration::from_millis(1500), stream.read_to_end(&mut raw)).await;
    read_response(&raw)
}

fn read_response(raw: &[u8]) -> Option<Value> {
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n")?;
    let (head, body) = (String::from_utf8_lossy(&raw[..split]).to_lowercase(), &raw[split + 4..]);
    if !head.lines().next()?.contains(" 200") {
        return None;
    }
    if !head.contains("transfer-encoding: chunked") {
        return serde_json::from_slice(body).ok();
    }
    let (mut rest, mut whole) = (body, Vec::new());
    while let Some(end) = rest.windows(2).position(|w| w == b"\r\n") {
        let size = std::str::from_utf8(&rest[..end]).ok()?;
        let size = usize::from_str_radix(size.split(';').next()?.trim(), 16).ok()?;
        let chunk = rest.get(end + 2..end + 2 + size)?;
        if size == 0 {
            break;
        }
        whole.extend_from_slice(chunk);
        rest = rest.get(end + 4 + size..)?;
    }
    serde_json::from_slice(&whole).ok()
}

// ---- Connecting --------------------------------------------------------------------------------

/// What a key must not be: the engine runs what begins with an exclamation mark as a command.
fn check_key(key: &str) -> Result<(), String> {
    if key.starts_with('!') || key.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("This does not look like a key. Copy it once more, without spaces or line breaks.".to_string());
    }
    Ok(())
}

/// Saves a key in the engine's store. It goes there through the engine's input and is written
/// nowhere else.
pub async fn save_key(setup: Setup, id: String, key: String) -> Result<(), String> {
    let key = key.trim();
    check_key(key)?;
    if id == NOT_OFFERED {
        return Err("This provider cannot be connected with a key.".to_string());
    }
    user_env::ready().await;
    setup.keeps_accounts_here().await?;
    let known = catalog().iter().find_map(|p| {
        let method = p.methods.iter().find(|m| m.id == id && m.kind == "key")?;
        Some((p.name.as_str(), method.prompt.as_deref()))
    });
    let saved = match known {
        Some((_, prompt)) => log_in_with(&setup, &id, key, prompt.unwrap_or_default()).await,
        None => store_key(&setup, &id, key).await,
    };
    saved.map_err(|why| {
        let why = if key.is_empty() { why } else { why.replace(key, "•••") };
        match known {
            Some((name, _)) if ["(401)", "(403)"].iter().any(|code| why.contains(code)) => {
                format!("{name} did not accept this key. Check that it is complete and still valid.")
            }
            _ => why,
        }
    })
}

/// Answers the engine's question for a key. It tries the key with the provider before it keeps it.
async fn log_in_with(setup: &Setup, id: &str, key: &str, prompt: &str) -> Result<(), String> {
    let mut cmd = setup.command(&["auth-broker", "login", id])?;
    let mut child = cmd
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Sangi's engine could not start: {e}"))?;
    let (Some(mut stdin), Some(mut stdout), Some(mut stderr)) =
        (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        return Err("Sangi's engine could not start.".to_string());
    };
    let answering = async {
        let errors = async {
            let mut all = Vec::new();
            let _ = stderr.read_to_end(&mut all).await;
            all
        };
        let talking = async {
            let (mut said, mut part) = (Vec::new(), [0; 1024]);
            let mut stdin = Some((&mut stdin, key));
            while let Ok(n @ 1..) = stdout.read(&mut part).await {
                said.extend_from_slice(&part[..n]);
                // What it is told before it asks is lost
                let text = String::from_utf8_lossy(&said);
                if text.contains(prompt) && text.trim_end().ends_with(':') {
                    if let Some((stdin, key)) = stdin.take() {
                        let _ = stdin.write_all(format!("{key}\n").as_bytes()).await;
                        let _ = stdin.flush().await;
                    }
                }
            }
            said
        };
        let (stderr, stdout) = tokio::join!(errors, talking);
        let status = child.wait().await.map_err(|e| e.to_string())?;
        Ok::<_, String>(Output { status, stdout, stderr })
    };
    let output = tokio::time::timeout(Duration::from_secs(60), answering)
        .await
        .map_err(|_| "The provider did not answer in time. Try again.".to_string())??;
    let said = String::from_utf8_lossy(&output.stdout);
    if output.status.success() && !said.contains("No credentials were stored") {
        return Ok(());
    }
    Err(reason(&output))
}

/// For providers the engine only reads a key for, with nothing it could try the key on.
async fn store_key(setup: &Setup, id: &str, key: &str) -> Result<(), String> {
    if key.is_empty() {
        return Err("Enter a key first.".to_string());
    }
    let mut cmd = setup.command(&["auth", "import", "-"])?;
    let mut child = cmd
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Sangi's engine could not start: {e}"))?;
    let given = json!({ "version": 1, "credentials": [
        { "provider": id, "credential": { "type": "api_key", "key": key, "source": "login" } }
    ] });
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(given.to_string().as_bytes()).await.map_err(|e| e.to_string())?;
    }
    let output = tokio::time::timeout(QUICK, child.wait_with_output())
        .await
        .map_err(|_| "Sangi's engine did not answer in time.".to_string())?
        .map_err(|e| e.to_string())?;
    if output.status.success() { Ok(()) } else { Err(reason(&output)) }
}

/// Forgets the keys and sign-ins of a provider, and the server if it is one the user has added.
pub async fn disconnect(setup: Setup, id: String) -> Result<(), String> {
    let file = setup.models_file()?;
    let text = models_file::read(&file)?;
    if models_file::has(&text, &id) {
        models_file::write(&file, &models_file::without(&text, &id))?;
    }
    setup.ask(&["auth-broker", "logout", &id], QUICK).await.map(drop)
}

/// Adds a server that speaks as OpenAI does, and says how many models it has.
pub async fn connect_server(setup: Setup, name: String, url: String, key: String) -> Result<Connected, String> {
    let id = models_file::id_of(&name).ok_or("Give the server a name.")?;
    if catalog().iter().flat_map(|p| &p.methods).any(|m| m.id == id) || id == NOT_OFFERED {
        return Err(format!("{id} is the name of a provider that Sangi knows. Choose another name."));
    }
    let address = models_file::address_of(&url).ok_or("Enter the address of the server, such as http://localhost:8000.")?;
    let key = key.trim();
    check_key(key)?;
    let file = setup.models_file()?;
    let before = models_file::read(&file)?;
    // Its key could not be put back if the new address or key turned out to be wrong
    if models_file::has(&before, &id) {
        return Err(format!("You have added a server named {id} already. Remove it first, or choose another name."));
    }
    let existed = file.is_file();
    models_file::write(&file, &models_file::with(&before, &id, &address, !key.is_empty())?)?;
    let trying = async {
        if !key.is_empty() {
            store_key(&setup, &id, key).await?;
        }
        let notices = refresh_models(&setup).await?;
        let check = "Check the address, the key, and that the server is running.";
        if let Some(why) = no_answer_from(&id, &notices) {
            return Err(format!("No models came from {address}. {check} The answer was: {why}"));
        }
        let (listed, mistake) = models(&setup).await?;
        let added = listed.into_iter().find(|m| m.provider == id);
        added.ok_or_else(|| mistake.unwrap_or_else(|| format!("No models came from {address}. {check}")))
    };
    let tried = trying.await;
    if tried.is_err() {
        let _ = if existed { models_file::write(&file, &before) } else { std::fs::remove_file(&file).map_err(|e| e.to_string()) };
        if !key.is_empty() {
            let _ = setup.ask(&["auth-broker", "logout", &id], QUICK).await;
        }
    }
    tried
}

pub async fn read_models_yml(setup: Setup) -> Result<(String, String), String> {
    user_env::ready().await;
    let path = setup.models_file()?;
    Ok((path.to_string_lossy().to_string(), models_file::read(&path)?))
}

pub fn write_models_yml(setup: Setup, content: &str) -> Result<(), String> {
    models_file::write(&setup.models_file()?, content)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_of_providers_is_whole() {
        let ids: Vec<&str> = catalog().iter().map(|p| p.methods[0].id.as_str()).collect();
        for wanted in ["zai", "opencode-zen", "opencode-go", "groq", "openai", "openrouter", "ollama"] {
            assert!(ids.contains(&wanted), "{wanted}");
        }
        assert!(ids.len() > 100);
        assert!(!CATALOG.contains(NOT_OFFERED));
        let names: Vec<_> = env_names().collect();
        assert!(names.contains(&"ZAI_API_KEY") && names.contains(&"AWS_REGION"));
    }

    #[test]
    fn the_profile_comes_before_the_command() {
        let setup = Setup { profile: Some(" work ".into()), ..Default::default() };
        assert_eq!(setup.args(&["login", "zai"]), ["--profile", "work", "login", "zai"]);
        assert_eq!(Setup::default().args(&["login"]), ["login"]);
    }

    #[test]
    fn settings_for_sessions_count_first() {
        let extra_env = HashMap::from([(" ZAI_API_KEY ".to_string(), "k".to_string()), ("GROQ_API_KEY".into(), " ".into())]);
        let setup = Setup { extra_env, ..Default::default() };
        assert_eq!(setup.var("ZAI_API_KEY").as_deref(), Some("k"));
        assert_eq!(setup.var("GROQ_API_KEY"), None);

        let folder = std::env::temp_dir().join("own");
        let extra_env = [("PI_CODING_AGENT_DIR".to_string(), folder.to_string_lossy().to_string())].into();
        let setup = Setup { profile: Some("default".into()), extra_env, ..Default::default() };
        assert_eq!(setup.models_file().unwrap(), folder.join("models.yml"));
    }

    #[test]
    fn reads_what_the_engine_lists() {
        let offered = read_offered("Notice: hello\n[{\"id\":\"zai\",\"name\":\"Z.AI\"},{\"id\":\"antigravity-cli\",\"name\":\"A\"},{\"id\":\"x\"}]\n");
        assert_eq!(offered.iter().map(|p| (p.id.as_str(), p.name.as_str())).collect::<Vec<_>>(), [("zai", "Z.AI"), ("x", "x")]);
        assert!(read_offered("nonsense").is_empty());

        let models = read_models(r#"{"models":[{"provider":"b","id":"m/1","selector":"b/m/1"},{"provider":"a","id":"2"},{"provider":"b","id":"3"}]}"#).unwrap();
        assert_eq!(models.iter().map(|m| (m.provider.as_str(), m.count, m.selector.as_str())).collect::<Vec<_>>(), [("a", 1, "a/2"), ("b", 2, "b/m/1")]);
        assert_eq!(read_models("{\"models\":[]}"), Some(vec![]));
        assert_eq!(read_models("oops"), None);
    }

    #[test]
    fn hears_what_the_engine_says_in_passing() {
        let broken = "Warning: models.yml validation failed — custom providers disabled\nFailed to load config file models, Unexpected token\n";
        assert!(mistake_in_models_file(broken).unwrap().ends_with("left out. Failed to load config file models, Unexpected token"));
        let silent = "Warning: srv model discovery failed (cached): HTTP 401 from http://h/v1/models\n";
        assert_eq!(mistake_in_models_file(silent), None);
        assert_eq!(no_answer_from("srv", silent).as_deref(), Some("HTTP 401 from http://h/v1/models"));
        assert_eq!(no_answer_from("sr", silent), None);
    }

    #[test]
    fn reads_what_opencode_is_connected_to() {
        let printed = r#"[{"id":"zai-coding-plan","name":"Z.AI","connections":[{"label":"a"}]},{"id":"groq","connections":[]},{"id":"openai"}]"#;
        assert_eq!(read_open_code(printed).unwrap(), ["zai-coding-plan", "openai"]);
        assert_eq!(read_open_code("Unknown command"), None);
    }

    #[test]
    fn says_what_went_wrong_in_one_line() {
        let failed = |stderr: &str| Output {
            status: Default::default(),
            stdout: b"Paste your key: Validating API key...".to_vec(),
            stderr: stderr.as_bytes().to_vec(),
        };
        let crash = "134 |   const s = o;\n        ^\nProviderHttpError: Z.AI API key validation failed (401): {}\n      at d (x.ts:1)\n";
        assert_eq!(reason(&failed(crash)), "Z.AI API key validation failed (401): {}");
        assert_eq!(reason(&failed("error: No broker\n")), "No broker");
        assert_eq!(reason(&failed("")), "Paste your key: Validating API key...");
    }

    #[test]
    fn refuses_what_is_no_key() {
        for bad in ["!rm -rf /", "a\nb", "a b", "a\u{7}"] {
            assert!(check_key(bad).is_err(), "{bad}");
        }
        assert!(check_key("sk-abc_1.2").is_ok());
    }

    #[test]
    fn finds_where_a_server_is() {
        let at = |set: &str| server_address(Some(set.to_string()), 11434);
        assert_eq!(server_address(None, 11434), ("127.0.0.1".into(), 11434));
        assert_eq!(at("0.0.0.0"), ("127.0.0.1".into(), 11434));
        assert_eq!(at("host:99"), ("host".into(), 99));
        assert_eq!(at("http://host:99/v1"), ("host".into(), 99));
        assert_eq!(at("http://host"), ("host".into(), 80));
        assert_eq!(at(":99"), ("127.0.0.1".into(), 99));
    }

    #[test]
    fn reads_plain_and_chunked_answers() {
        let plain = b"HTTP/1.1 200 OK\r\nContent-Length: 13\r\n\r\n{\"models\":[]}";
        assert_eq!(read_response(plain), Some(json!({ "models": [] })));
        let chunked = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{\"mo\r\n9\r\ndels\":[]}\r\n0\r\n\r\n";
        assert_eq!(read_response(chunked), Some(json!({ "models": [] })));
        assert_eq!(read_response(b"HTTP/1.1 404 Not Found\r\n\r\n{}"), None);
    }

    /// Asks the real engine when it is there, with a store of its own that starts out empty.
    #[tokio::test]
    async fn works_with_the_real_engine() {
        if resolve_omp_binary(None).is_none() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("sangi-providers-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let folder = dir.to_string_lossy().to_string();
        let setup = Setup {
            extra_env: ["PI_CODING_AGENT_DIR", "HOME", "USERPROFILE"].map(|n| (n.to_string(), folder.clone())).into(),
            cwd: Some(folder),
            ..Default::default()
        };
        let printed = setup.ask(&["auth-broker", "list", "--json"], QUICK).await.unwrap();
        let offered = read_offered(&printed);
        assert!(offered.len() > 80 && offered.iter().any(|p| p.id == "zai"));

        save_key(setup.clone(), "groq".into(), "gsk_not_a_real_key".into()).await.unwrap();
        save_key(setup.clone(), "opencode-go".into(), "sk-not-a-real-key".into()).await.unwrap();
        let connected = models(&setup).await.unwrap().0;
        for id in ["groq", "opencode-go"] {
            assert!(connected.iter().any(|m| m.provider == id && m.count > 0), "{id}");
        }
        setup.ask(&["auth-broker", "logout", "groq"], QUICK).await.unwrap();
        assert!(!models(&setup).await.unwrap().0.iter().any(|m| m.provider == "groq"));

        setup.ask(&["config", "set", "disabledProviders", r#"["opencode-go","zai"]"#], QUICK).await.unwrap();
        assert!(!models(&setup).await.unwrap().0.iter().any(|m| m.provider == "opencode-go"));
        switch_on(setup.clone(), "opencode-go".into()).await.unwrap();
        assert_eq!(switched_off(&setup).await.unwrap(), ["zai"]);
        assert!(models(&setup).await.unwrap().0.iter().any(|m| m.provider == "opencode-go"));

        // A project that switches one off itself neither gets lost nor counts for the others
        let project = dir.join("project");
        std::fs::create_dir_all(project.join(".omp")).unwrap();
        std::fs::write(project.join(".omp").join("config.yml"), "disabledProviders: [groq, openai]\n").unwrap();
        let there = Setup { cwd: Some(project.to_string_lossy().to_string()), ..setup.clone() };
        assert!(switch_on(there, "groq".into()).await.is_err());
        assert_eq!(switched_off(&setup).await.unwrap(), ["zai"]);

        // The engine remembers the models of a server that is gone
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let serving = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let _ = stream.read(&mut [0; 4096]).await;
                let body = r#"{"object":"list","data":[{"id":"m1","object":"model"}]}"#;
                let head = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close";
                let _ = stream.write_all(format!("{head}\r\nContent-Length: {}\r\n\r\n{body}", body.len()).as_bytes()).await;
            }
        });
        let add = |address: &str| connect_server(setup.clone(), "srv".into(), address.into(), "k".into());
        assert_eq!(add(&address).await.unwrap().count, 1);
        serving.abort();
        assert!(add(&address).await.unwrap_err().contains("already"));
        disconnect(setup.clone(), "srv".into()).await.unwrap();
        assert!(add(&address).await.unwrap_err().contains("No models came from"));

        std::fs::write(dir.join("models.yml"), "providers:\n  a:\n  b: [\n").unwrap();
        assert!(models(&setup).await.unwrap().1.unwrap().contains("models.yml"));
        std::fs::remove_file(dir.join("models.yml")).unwrap();

        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let serving = tokio::spawn(async move {
            while let Ok((mut stream, _)) = listener.accept().await {
                let _ = stream.read(&mut [0; 4096]).await;
                let body = r#"{"object":"list","data":[{"id":"m","object":"model"}]}"#;
                let head = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close";
                let answer = format!("{head}\r\nContent-Length: {}\r\n\r\n{body}", body.len());
                let _ = stream.write_all(answer.as_bytes()).await;
            }
        });
        let added = connect_server(setup.clone(), "Mine".into(), address, String::new()).await.unwrap();
        assert_eq!((added.provider.as_str(), added.count), ("mine", 1));
        assert!(dir.join("models.yml").is_file());
        serving.abort();

        // What an add-on of the user prints is not taken for the answer
        let add_ons = dir.join("extensions");
        std::fs::create_dir_all(&add_ons).unwrap();
        std::fs::write(add_ons.join("chatty.ts"), "console.log('hello'); export default function () {}").unwrap();
        let printed = setup.ask(&["models", "--json"], QUICK).await.unwrap();
        assert!(printed.starts_with("hello"));
        assert!(read_models(&printed).is_some_and(|list| list.iter().any(|m| m.provider == "opencode-go")));
        let _ = std::fs::remove_dir_all(dir);
    }
}
