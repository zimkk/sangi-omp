<div align="center">

<picture>
  <img src="./docs/assets/banner.svg" alt="Sangi: a desktop workspace for AI coding agents" width="100%" />
</picture>

<br />
<br />

**A native desktop workspace for AI coding agents.**

*Parallel agents on the providers you are signed in to and on local LLMs, a built-in browser (Windows), Git source control, terminals, and MCP & Skills management. Built with Rust, Tauri v2, and React 19, without Electron.*

<p>
  <a href="https://github.com/zimkk/sangi-omp/releases/latest"><img src="https://img.shields.io/github/v/release/zimkk/sangi-omp?style=flat-square&label=Download&color=e86f4a" alt="Latest Release" /></a>
  <a href="https://github.com/zimkk/sangi-omp/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/zimkk/sangi-omp/ci.yml?style=flat-square&label=CI&color=34d399" alt="CI Status" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Rust-Tauri%20v2-orange?style=flat-square&logo=rust&logoColor=white" alt="Rust + Tauri v2" />
  <img src="https://img.shields.io/badge/Tooling-Bun-f9f1e1?style=flat-square&logo=bun&logoColor=black" alt="Bun" />
  <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-26232b?style=flat-square" alt="Cross-platform" />
</p>

[Download](#-download--install) · [Features](#-features) · [Architecture](#-architecture) · [Build from Source](#-build-from-source) · [Providers & Local LLMs](#-providers--local-llms) · [Shortcuts](#%EF%B8%8F-keyboard-shortcuts)

</div>

---

## Why Sangi?

One place to run AI coding agents, on your own accounts and on local models. Sangi runs on the open-source [Oh My Pi (`omp`)](https://github.com/can1357/oh-my-pi) engine: it installs the engine when it is missing, and tells you when there is an update.

- **A real agent engine**: each tab runs its own `omp --mode rpc-ui` process. Sign-ins go through the engine and stay in its store on your computer, encrypted when your system's credential store is available. See [SECURITY.md](./SECURITY.md) for what is stored where.
- **Native, without Electron**: a Rust backend on Tauri v2, shown in the webview your system already has, on **macOS, Windows, and Linux**. Each open tab adds an engine process, so memory use grows with the number of tabs.
- **Its own look**: a voxel identity, an optional animated start screen, 5 accents (`Ember`, `Amber`, `Jade`, `Cobalt`, `Mono`), and light, dark, and system themes.

---

## ✨ Features

| Category | Capabilities |
| :--- | :--- |
| **Parallel Agent Tabs** | Run several sessions at once (`⌘T`), in different repositories or in isolated **Git Worktrees** (**Worktree** under the prompt), with live streaming, tool call diffs, and thinking timers. **Rewind** takes the conversation back to an earlier message; files changed since then stay as they are. |
| **Your Accounts & Local LLMs** | Use **Claude Pro/Max**, **OpenAI Codex / ChatGPT**, **Google AI Ultra**, **GitHub Copilot**, and **Local LLMs** (**Ollama**, **LM Studio**, **llama.cpp**, **vLLM**, other OpenAI-compatible servers) side by side, and switch models mid-chat. **Antigravity (`agy`)** models work for agents, not for the chat itself. Pick the `--smol`, `--slow`, and `--plan` role models in Settings. |
| **Git Source Control** | The **Git Inspector (`⌘I`)** lists staged and unstaged files, with unified or side-by-side diffs against the last commit. Stage and unstage one file or all, discard a file's changes (at once, for good), switch and create branches, pull, push, stash, and pop. Commit what is staged (`⌘Enter`), or let **AI Commit** (`/commit`) commit what the session's agents changed. Shows the diffs of recent commits. |
| **Terminal** | A drawer with several terminal tabs (`⌘J`) running your own shell (Windows PowerShell on Windows). `⌘`+click a web address to open it: what runs on this computer, such as a dev server, opens in Sangi's browser (Windows), everything else in your usual one. **Send to Sangi** puts the selected output, or the last 40 lines, in your message. Hiding the drawer keeps everything in it running, dev servers included. Each folder has its own terminals, which go on when you open a session elsewhere; a dot on the terminal button shows that something still runs out of sight. A shell and what runs in it end when you close its tab, restart it, delete its worktree, or quit Sangi. |
| **Permission Modes** | Cycle **`Ask` → `Plan` → `Auto-edits` → `Bypass`** (`⇧Tab`). `Ask` confirms file edits, commands, and starting agents. `Plan` only explores, and writes a plan for you to approve. `Auto-edits` accepts file edits inside the session's folder and confirms the rest. `Bypass` runs everything without asking. Reading files is never confirmed. |
| **Composer** | Paste or drop images (`⌘V`), mention files with `@`, run `/` commands and `!bash`, and queue a follow-up with `⌥Enter`. |
| **Model Picker** | Search every model your providers offer, with recent models first, provider groups, context windows, and role tags. Star a model to start new sessions on it. |
| **Resizable Layout** | Drag the edges of the sidebar, inspector, terminal, and browser, zoom the whole interface (`⌘+` / `⌘-`), and choose the chat width. Your layout is remembered. |
| **Board & Model Comparison** | See all open sessions by status (`⌘⇧O`) and answer their requests in one place. In a Git repository, run one task on up to four models, each in its own **Git Worktree** starting from your last commit. Compare changes and cost, then review, merge, or discard each one. Warns when two sessions change the same file. |
| **Live Flow Designer** | Draw a plan as connected steps, give each to an agent or a model, choose who leads, and watch the agents work through it in real time. Drag, zoom, message or stop any agent, and add steps while it runs. |
| **Limits & Alerts** | Set a spending limit per session and how many agents run at once, and get notified when a background session finishes or needs you. At the limit no new model requests are sent; ones already running can go over it, and agents in their own programs are not counted. |
| **Agent Teams** | Almost any model can lead, and hands work to a **Team** you set up: Claude writes the code while Codex reviews it and another agent checks a video, all at once. Every agent has its own live chat: read it, write to it, or stop it, and see its model, tokens, and, where the program reports it, cost. |
| **Agents in Their Own Programs** | Agents on Antigravity models run in Google's `agy`. When Sangi cannot run another agent itself, the lead can start it in its provider's own CLI instead (`codex` or `claude`, when installed and signed in). You follow them like every other agent, with live chat, messages, stop, and a label that says where they run. They get the session's permission mode, but apply it by their own rules: they can edit project files in `Ask` too, and `claude` never asks in Sangi. **No editing tools** takes an agent's edit tools away and tells it not to change files. |
| **Projects & Memory** | Pick the folder, branch, and **Worktree** right under the prompt. Each project keeps its own instructions and an optional memory that every new session gets, worktrees included, and that you can edit. |
| **Session Folders & Workspaces** | Group threads into folders by dragging them, and let one session work in several folders at once. |
| **In-App Updates** | Shows when Sangi needs an update, engine included, and installs it when you choose **Update**. See [Updating](#updating) for how this works on each system. |
| **Built-in Browser** (Windows) | A real browser in a pane beside the chat (`⌘⇧B`): tabs, page zoom, phone and tablet sizes, developer tools, and its own saved sign-ins. The session's agent can open pages, read, click, type, take screenshots, and read the console and network, with the accounts you are signed in to there. It asks before it uses a site, and you allow it for the session or for good. It does not ask for `localhost`, for the project's own files, or in `Bypass`. You can take over at any moment. Point at anything on a page to show it to the agent. |
| **MCP, Skills & Rules** | In **Settings (`⌘,`)**: add, test, and remove MCP servers for one project or for all, copy servers from Claude's config (without their environment variables), edit `AGENTS.md` and `CLAUDE.md`, see and write skills (`SKILL.md`), and save prompts as workflows. Import a session from Claude Code, Codex, or Antigravity. |

---

## 🏗 Architecture

```mermaid
flowchart LR
    UI["React 19 + TypeScript + Tailwind v4"]
    IPC["Tauri v2 IPC & Events"]
    subgraph Rust["Rust Backend (src-tauri)"]
        OMP["Sessions\n(one omp process per tab)"]
        LAG["Agents in other programs"]
        PTY["Terminals\n(portable-pty)"]
        GIT["Files & Git\n(status, diff, branches, worktrees)"]
        PROV["Providers\n(models, local servers, models.yml)"]
        MNG["Projects & Extensions\n(MCP, skills, instructions, memory)"]
        WEB["Browser\n(WebView2, Windows only)"]
        UPD["Updates"]
    end
    CLI["Oh My Pi (omp)"]
    PROG["agy · claude · codex"]
    LOCAL["Local LLM Servers\n(Ollama · LM Studio · llama.cpp · vLLM)"]
    GH["GitHub Releases"]

    UI <--> IPC
    IPC <--> OMP
    IPC <--> LAG
    IPC <--> PTY
    IPC <--> GIT
    IPC <--> PROV
    IPC <--> MNG
    IPC <--> WEB
    IPC <--> UPD
    OMP <--> CLI
    LAG <--> PROG
    PROV <--> CLI
    PROV <--> LOCAL
    UPD --> CLI
    UPD --> GH
```

---

## 📦 Download & Install

### One-Line Installer

Installs the engine Sangi runs on, if it is not there yet, and then **Sangi**.

**macOS & Linux:** puts the app in `/Applications`, or the AppImage in `~/.local/bin`.
```bash
curl -fsSL https://raw.githubusercontent.com/zimkk/sangi-omp/main/scripts/install.sh | sh
```

**Windows (PowerShell):** downloads and opens the `.msi`, which installs for all users and asks for administrator rights. If you already have Sangi from the `setup.exe`, update it in the app instead, or you get a second copy.
```powershell
irm https://raw.githubusercontent.com/zimkk/sangi-omp/main/scripts/install.ps1 | iex
```

### Installers

Or download an installer from **[GitHub Releases](https://github.com/zimkk/sangi-omp/releases/latest)**. On first launch Sangi installs the engine if it is missing.

| Platform | Installer |
| :--- | :--- |
| **macOS (Apple Silicon M1–M5)** | `Sangi-omp_*_aarch64.dmg` |
| **macOS (Intel)** | `Sangi-omp_*_x64.dmg` |
| **Windows (x64)** | `Sangi_*_x64-setup.exe` (only for you, no administrator rights) or `Sangi_*_x64_en-US.msi` (for all users) |
| **Linux (x64)** | `Sangi_*_amd64.AppImage`, `Sangi_*_amd64.deb`, or `Sangi-*.x86_64.rpm` |

> **macOS unsigned app note:** If you download the `.dmg` manually and Gatekeeper warns about an unidentified developer, run `xattr -cr /Applications/Sangi-omp.app` once after dragging it to `/Applications` (the one-line installer handles this automatically).
>
> **Windows unsigned app note:** The Windows installers are not signed either. If SmartScreen says that Windows protected your PC, choose **More info**, then **Run anyway**.

Source control, branches, worktrees, and model comparison also need [Git](https://git-scm.com), which Sangi does not install.

### Updating

Sangi checks for updates at startup and every six hours. When there is one, a **Sangi needs an update** card appears in the sidebar; nothing is installed until you choose **Update**. Open **Settings → Updates** to check on demand or turn automatic checks off.

- **The engine:** updated in place, without closing Sangi. Idle sessions restart on it; working ones move to it when they are reconnected.
- **Windows:** downloads and opens the new installer, and closes Sangi.
- **macOS (in `/Applications`) and Linux AppImage:** installs the new version, then offers a restart.
- **Linux `.deb` / `.rpm`:** download the new package from [GitHub Releases](https://github.com/zimkk/sangi-omp/releases/latest).

Sangi itself is not updated while a session is working or waiting for your answer.

> Up to version 0.3 the app was called Sangi-omp. The update replaces it and keeps your settings and sessions. On Windows, pin Sangi to the taskbar again if you had it pinned. On macOS the app file is still named `Sangi-omp.app`.
>
> Version 0.1.1 and earlier have no updater, so install the latest version once by hand, with the same kind of installer as before.

---

## 🚀 Build from Source

### Prerequisites

| Tool | Purpose | Install |
| :--- | :--- | :--- |
| **[Oh My Pi (`omp`)](https://github.com/can1357/oh-my-pi)** | The engine, version 19 or later | Nothing to do: Sangi installs it on first launch if it is missing |
| **[Bun](https://bun.sh)** | Package manager, script & test runner | `curl -fsSL https://bun.sh/install \| bash` |
| **[Rust](https://rustup.rs)** | Builds the Tauri v2 backend | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` |

> The commands are for macOS and Linux; on Windows, follow the links. Tauri also needs the Microsoft C++ Build Tools on Windows, the Xcode Command Line Tools on macOS, and WebKitGTK packages on Linux: see [Tauri Prerequisites](https://v2.tauri.app/start/prerequisites/).

### Clone, Install & Run

```bash
git clone https://github.com/zimkk/sangi-omp.git
cd sangi-omp
bun install
bun run tauri:dev
```

### Build Installers

Builds the installers for the system you are on, into `src-tauri/target/release/bundle`:

```bash
bun run tauri:build
```

### Run Unit & Live `omp` Integration Tests

```bash
# TypeScript frontend tests
bun test

# Typecheck + production bundle
bun run build

# Rust backend unit tests + live `omp --mode rpc-ui` roundtrip test
# (the live test is skipped when omp is not installed)
cargo test --lib --manifest-path src-tauri/Cargo.toml
```

---

## 🔑 Providers & Local LLMs

Open **Settings (`⌘,`) → Accounts & Models** to see which agents and local servers are on this computer, and connect as many as you like. **Sign in** runs the command below for you, inside Sangi. **All OAuth** lists every sign-in the engine offers.

| Provider | Auth / Connection Method | Notes |
| :--- | :--- | :--- |
| **Claude (Anthropic)** | `omp login anthropic` | Uses your Claude Pro / Max subscription or `ANTHROPIC_API_KEY` |
| **OpenAI Codex / ChatGPT** | `omp login openai-codex` | Uses ChatGPT Plus / Pro subscription |
| **Google AI Ultra (Gemini)** | `omp login google-ai-ultra` | Needs an active Google AI Ultra subscription. Signs in through your browser |
| **Antigravity CLI (`agy`)** | Install `agy` and sign in to it | Gives the agents of your team Gemini and the other models `agy` offers, run in Google's own program. Not for the lead: Google [does not allow](https://antigravity.google/docs/faq) its sign-in in other programs, so `omp` is refused |
| **GitHub Copilot** | `omp login github-copilot` | Supports github.com and GitHub Enterprise |
| **Local LLMs** | **Use with Sangi** on a server that was found, or enter its address and models | Finds Ollama (`:11434`), LM Studio (`:1234`), llama.cpp (`:8080`), and vLLM (`:8000`) while they run. Any other OpenAI-compatible server works too. Saved in `~/.omp/agent/models.yml`, which you can edit in Sangi |

> You can be signed in to several providers at once and use local LLMs next to them. Switch models at any time, or run different providers in parallel tabs.

---

## ⌨️ Keyboard Shortcuts

On Windows and Linux, `⌘` is `Ctrl`, `⌥` is `Alt`, and `⇧` is `Shift`.

| Shortcut | Action |
| :--- | :--- |
| `⌘K` | Command palette (actions, workflows, recent sessions, `/commands`, `@files`, models) |
| `⌘,` | Open Settings |
| `⌘M` | Open Accounts & Models |
| `⌘T` / `⌘W` | New parallel tab / Close active tab |
| `⌘N` | Fresh session in the active tab, or in a new tab while this one is working |
| `⌘B` | Toggle left sidebar |
| `⌘⇧O` | Open the board of open sessions, or go back to chat |
| `⌘I` | Toggle right inspector (Git Changes, Plan & Artifacts, Files, Agents, Session & RPC Log) |
| `⌘⇧B` | Open or close the browser (Windows) |
| `⌘J` | Show or hide the terminal, which keeps running |
| `⌘`+click | Open a web address in the terminal |
| `⌘+` / `⌘-` / `⌘0` | Zoom the interface in / out / reset |
| `⇧Tab` | In the message box: cycle permission mode (`Ask` → `Plan` → `Auto-edits` → `Bypass`) |
| `Enter` / `⇧Enter` | Send, also into the running turn / New line. Settings can require `⌘Enter` to send |
| `⌥Enter` | Queue the message for after the running turn (`⌘⌥Enter` if `⌘Enter` sends) |
| `Esc` | Close a dialog, menu, or agent chat; otherwise stop the running turn |

On Windows and Linux, `Ctrl` shortcuts other than zoom and `Ctrl+J` go to the shell while you type in the terminal. While the browser has the keyboard, `Ctrl+T`, `Ctrl+W`, and `Ctrl+L` open a page, close it, and go to the address bar.

---

## 🤝 Contributing & Security

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) for development guidelines, code architecture, and PR checklists.
- See [SECURITY.md](./SECURITY.md) for our local-first security model and vulnerability reporting process.
- See [CHANGELOG.md](./CHANGELOG.md) for release history.

## 👤 Author

Created & maintained by **Hassan "zimkk" Nazir** — [GitHub (@zimkk)](https://github.com/zimkk) · [Repository](https://github.com/zimkk/sangi-omp)

## 📄 License

Released under the [MIT License](./LICENSE).
