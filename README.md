<div align="center">

<picture>
  <img src="./docs/assets/banner.svg" alt="Sangi: a desktop workspace for AI coding agents" width="100%" />
</picture>

<br />
<br />

**A native desktop workspace for AI coding agents, built in Rust.**

*Zero Electron bloat. Parallel agents, every provider you are signed in to and local LLMs, a built-in browser, VS Code–grade Git Source Control, native PTY terminals, and MCP & Skills management — powered by Rust, Tauri v2, React 19, and Bun.*

<p>
  <a href="https://github.com/zimkk/sangi-omp/releases/latest"><img src="https://img.shields.io/github/v/release/zimkk/sangi-omp?style=flat-square&label=Download&color=e86f4a" alt="Latest Release" /></a>
  <a href="https://github.com/zimkk/sangi-omp/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/zimkk/sangi-omp/ci.yml?style=flat-square&label=CI&color=34d399" alt="CI Status" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" /></a>
  <img src="https://img.shields.io/badge/Rust-Tauri%20v2-orange?style=flat-square&logo=rust&logoColor=white" alt="Rust + Tauri v2" />
  <img src="https://img.shields.io/badge/Runtime-Bun-f9f1e1?style=flat-square&logo=bun&logoColor=black" alt="Bun" />
  <img src="https://img.shields.io/badge/Platform-macOS%20%7C%20Windows%20%7C%20Linux-26232b?style=flat-square" alt="Cross-platform" />
</p>

[Download](#-download--install) · [Features](#-features) · [Architecture](#-architecture) · [Build from Source](#-build-from-source) · [Providers & Local LLMs](#-providers--local-llms) · [Shortcuts](#%EF%B8%8F-keyboard-shortcuts)

</div>

---

## Why Sangi?

One place to work with every AI coding agent you use, on your own accounts, without Electron bloat. Sangi runs on the open-source [Oh My Pi (`omp`)](https://github.com/can1357/oh-my-pi) engine, which it installs and keeps up to date for you.

- **A real agent engine**: each tab runs its own `omp --mode rpc-ui` process over NDJSON stdio. No API wrapper, no proxy, no credential duplication — your tokens stay in the engine's encrypted credential vault.
- **Native Rust Performance** — Built on Tauri v2, Tokio async I/O, `portable-pty`, and `ignore` — tiny memory footprint and instant startup across **macOS, Windows, and Linux**.
- **Signature Obsidian & Ember Craft** — Original 30° isometric voxel identity, optional animated start-screen watermark, 5 live brand accents (`Ember`, `Amber`, `Jade`, `Cobalt`, `Mono`), and Alabaster Light / Obsidian Dark / System themes.

---

## ✨ Features

| Category | Capabilities |
| :--- | :--- |
| **Parallel Agent Tabs** | Run multiple concurrent sessions (`⌘T`) across repositories or isolated **Git Worktrees** (**Worktree** under the prompt) with live streaming indicators, tool call diffs, thinking timers, and per-turn **Checkpoints & Rewind**. |
| **Multi-Provider OAuth & Local LLMs** | Auto-detects installed & signed-in agents on your machine. Use **Claude Pro/Max**, **OpenAI Codex / ChatGPT**, **Google AI Ultra**, **Antigravity CLI (`agy`)**, **GitHub Copilot**, and **Local LLMs** (**Ollama**, **LM Studio**, **llama.cpp**, **vLLM**, custom OpenAI-compatible servers) **simultaneously** — switch models mid-chat or assign `--smol`, `--slow`, and `--plan` roles. |
| **VS Code–Grade Git Source Control** | Built-in **Git Inspector (`⌘I`)** with Staged vs. Unstaged diffs, per-file & batch Stage/Unstage/Discard, Branch Switcher & Creator, Pull/Push, Stash/Pop, Commit Box (`⌘Enter`) + AI Commit (`/commit`), Recent Commit History diffs, and **Unified / Side-by-Side Split Diff** views. |
| **Native `sangi://shell` Terminal** | Cross-platform Rust `portable-pty` + `xterm.js` multi-tab terminal drawer (`⌘J`) with curated Obsidian & Ember ANSI palettes, live in-place font/cursor customization (never kills your running shell), and one-click **Send to Sangi** to pipe terminal errors straight to the agent. |
| **Safety & Permission Modes** | Cycle **`Ask` → `Plan` → `Auto-edits` → `Bypass`** (`⇧Tab`) to decide what runs without asking: `Ask` confirms every tool that needs approval, `Plan` uses the engine's native plan mode, and `Auto-edits` accepts file edits inside the workspace only. Includes image paste/drag-and-drop (`⌘V`), `@file` fuzzy mentions, `/` live slash commands, `!bash` inline execution, and `⌥Enter` follow-up queuing. |
| **Model Picker** | Search every model your providers offer, with recent models first, provider groups, context windows, and role tags. Star a model to start new sessions on it. |
| **Resizable Layout** | Drag the edges of the sidebar, inspector, and terminal, zoom the whole interface (`⌘+` / `⌘-`), and choose the chat width. Your layout is remembered. |
| **Board & Model Comparison** | See all sessions by status (`⌘⇧O`) and answer their requests in one place. Run one task on up to four models in separate **Git Worktrees**, compare changes and cost, then review, merge, or discard each one. Warns when two sessions change the same file. |
| **Live Flow Designer** | Draw a plan as connected steps, give each to an agent or a model, choose who leads, and watch the agents work through it in real time. Drag, zoom, message or stop any agent, and add steps while it runs. |
| **Limits & Alerts** | Cap what a session may spend and how many agents run at once, and get notified when a background session finishes or needs you. |
| **Agent Teams** | Any model leads, and hands work to a **Team** you set up: Claude writes the code while Codex reviews it and another agent checks a video, all at once. Every agent has its own live chat: read it, write to it, or stop it, and see its model, tokens, and cost. |
| **Agents in Their Own Programs** | Agents on Antigravity models run in Google's `agy`. When Sangi cannot run another agent itself, the lead can start it in its provider's own CLI instead (`codex` or `claude`, when installed and signed in). They look and work like every other agent: live chat, messages, approvals, stop, and a label that says where they run. |
| **Projects & Memory** | Pick the folder, branch, and **Worktree** right under the prompt. Each project keeps its own instructions and an optional memory that every new session gets, worktrees included, and that you can edit. |
| **Session Folders & Workspaces** | Group threads into folders by dragging them, and let one session work in several folders at once. |
| **In-App Updates** | Shows when Sangi needs an update and installs it with one click, engine included. |
| **Built-in Browser** (Windows) | A real browser in a pane beside the chat (`⌘⇧B`): tabs, page zoom, phone and tablet sizes, developer tools, and its own saved sign-ins. Agents can open pages, read, click, type, take screenshots, and read the console and network. They ask you once per site, never for a project on this computer, and you can take over at any moment. Point at anything on a page to show it to the agent. |
| **MCP, Skills & Rules Manager** | Unified **Settings (`⌘,`)** with project/user/Claude MCP server CRUD & `/mcp reload`, inline `AGENTS.md` & `CLAUDE.md` editor, `SKILL.md` browser & generator, reusable prompt workflows, and session import (`--from-claude`, `--from-codex`, `--from-agy`). |

---

## 🏗 Architecture

```mermaid
flowchart LR
    UI["React 19 + TypeScript + Tailwind v4\n(Bun + Vite)"]
    IPC["Tauri v2 Typed IPC & Events"]
    subgraph Rust["Rust Backend Core (src-tauri)"]
        OMP["OmpManager\n(Async NDJSON stdio + Gen Guard)"]
        PTY["TerminalManager\n(portable-pty Cross-Platform)"]
        GIT["Workspace & Git Engine\n(Status, Diff, Branches, Worktrees)"]
        PROV["Providers & Auto-Detect\n(omp models, Localhost Probe, models.yml)"]
        MNG["Extensions Manager\n(MCP, SKILL.md, AGENTS.md, Sessions)"]
    end
    CLI["Oh My Pi Binary\n(omp --mode rpc-ui / omp login)"]
    LOCAL["Local LLM Servers\n(Ollama · LM Studio · llama.cpp · vLLM)"]

    UI <--> IPC
    IPC <--> OMP
    IPC <--> PTY
    IPC <--> GIT
    IPC <--> PROV
    IPC <--> MNG
    OMP <--> CLI
    PTY <--> CLI
    PROV <--> CLI
    PROV <--> LOCAL
```

---

## 📦 Download & Install

### One-Line Auto-Installer (Recommended)
Installs **Sangi** and, if it is not there yet, the engine it runs on:

**macOS & Linux**
```bash
curl -fsSL https://raw.githubusercontent.com/zimkk/sangi-omp/main/scripts/install.sh | sh
```

**Windows (PowerShell)**
```powershell
irm https://raw.githubusercontent.com/zimkk/sangi-omp/main/scripts/install.ps1 | iex
```

### Direct Native Installers
Or grab the prebuilt installer directly from **[GitHub Releases](https://github.com/zimkk/sangi-omp/releases/latest)** — on first launch Sangi sets up the engine for you:

| Platform | Installer |
| :--- | :--- |
| **macOS (Apple Silicon M1–M5)** | `Sangi-omp_*_aarch64.dmg` |
| **macOS (Intel)** | `Sangi-omp_*_x64.dmg` |
| **Windows (x64)** | `Sangi_*_x64_en-US.msi` / `*-setup.exe` |
| **Linux (x64)** | `Sangi_*.AppImage` / `.deb` |

> **macOS unsigned app note:** If you download the `.dmg` manually and Gatekeeper warns about an unidentified developer, run `xattr -cr /Applications/Sangi-omp.app` once after dragging it to `/Applications` (the one-line installer handles this automatically).

### Updating

Sangi checks for updates at startup and every six hours. When there is one, a **Sangi needs an update** card appears in the sidebar; nothing is installed until you choose **Update**. Open **Settings → Updates** to check on demand or turn automatic checks off.

- **The engine:** updated in place, without closing Sangi.
- **Windows:** downloads and opens the new installer, and closes Sangi.
- **macOS (in `/Applications`) and Linux AppImage:** installs the new version, then offers a restart.
- **Linux `.deb` / `.rpm`:** download the new package from [GitHub Releases](https://github.com/zimkk/sangi-omp/releases/latest).

> Up to version 0.3 the app was called Sangi-omp. The update replaces it and keeps your settings and sessions. On Windows, pin Sangi to the taskbar again if you had it pinned.
>
> Version 0.1.1 and earlier have no updater, so install the latest version once using any method above.

---

## 🚀 Build from Source

### Prerequisites

| Tool | Purpose | Install |
| :--- | :--- | :--- |
| **[Oh My Pi (`omp`)](https://github.com/can1357/oh-my-pi)** | Core AI coding harness (`v19+`) | Ensure `omp` is on `PATH` or `~/.local/bin/omp` |
| **[Bun](https://bun.sh)** | Frontend package manager, bundler & test runner | `curl -fsSL https://bun.sh/install \| bash` |
| **[Rust](https://rustup.rs)** | Native Tauri v2 backend & system prerequisites | `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` |

> Linux users also need Tauri's standard WebKitGTK system packages — see [Tauri Prerequisites](https://v2.tauri.app/start/prerequisites/).

### Clone, Install & Run

```bash
git clone https://github.com/zimkk/sangi-omp.git
cd sangi-omp
bun install
bun run tauri:dev
```

### Build Native Installers (`.dmg`, `.msi`/`.exe`, `.AppImage`/`.deb`)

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
cargo test --lib --manifest-path src-tauri/Cargo.toml
```

---

## 🔑 Providers & Local LLMs

Open **Settings (`⌘,`) → Accounts & Models** to auto-detect your installed agents and connect any combination simultaneously:

| Provider | Auth / Connection Method | Notes |
| :--- | :--- | :--- |
| **Claude (Anthropic)** | `omp login anthropic` | Uses your Claude Pro / Max subscription or `ANTHROPIC_API_KEY` |
| **OpenAI Codex / ChatGPT** | `omp login openai-codex` | Uses ChatGPT Plus / Pro subscription |
| **Google AI Ultra (Gemini)** | `omp login google-ai-ultra` | Direct Google browser OAuth — no extra CLI required |
| **Antigravity CLI (`agy`)** | Install `agy` and sign in to it | Gives the agents of your team Gemini models, run in Google's own program. Not for the lead: Google [does not allow](https://antigravity.google/docs/faq) its sign-in in other programs, so `omp` is refused |
| **GitHub Copilot** | `omp login github-copilot` | Supports github.com and GitHub Enterprise |
| **Local LLMs** | Auto-probed & registered in `~/.omp/agent/models.yml` | Ollama (`:11434`), LM Studio (`:1234`), llama.cpp (`:8080`), vLLM (`:8000`), or any custom OpenAI-compatible URL |

> Because `omp` stores credentials per provider, signing into Claude never blocks Codex, Google AI Ultra, Antigravity, or local LLMs — switch models mid-turn or run different providers across parallel tabs.

---

## ⌨️ Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `⌘K` | Global Command Palette (actions, workspaces, sessions, `/commands`, `@files`, models) |
| `⌘,` | Open Settings |
| `⌘M` | Open Accounts & Models |
| `⌘T` / `⌘W` | New parallel tab / Close active tab |
| `⌘N` | Fresh session in active tab |
| `⌘B` | Toggle left sidebar |
| `⌘⇧O` | Open the board of all sessions, or go back to chat |
| `⌘I` | Toggle right inspector (Git Changes, Plan & Artifacts, Files, Agents, Session & RPC Log) |
| `⌘⇧B` | Open or close the browser |
| `⌘J` | Toggle integrated `sangi://shell` terminal |
| `⌘+` / `⌘-` / `⌘0` | Zoom the interface in / out / reset |
| `⇧Tab` | Cycle permission mode (`Ask` → `Plan` → `Auto-edits` → `Bypass`) |
| `⌥Enter` | Queue follow-up prompt while streaming |
| `Esc` | Abort active generation |

---

## 🤝 Contributing & Security

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) for development guidelines, code architecture, and PR checklists.
- See [SECURITY.md](./SECURITY.md) for our local-first security model and vulnerability reporting process.
- See [CHANGELOG.md](./CHANGELOG.md) for release history.

## 👤 Author

Created & maintained by **Hassan "zimkk" Nazir** — [GitHub (@zimkk)](https://github.com/zimkk) · [Repository](https://github.com/zimkk/sangi-omp)

## 📄 License

Released under the [MIT License](./LICENSE).
