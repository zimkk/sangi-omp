# Changelog

All notable changes to **Sangi-omp** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.0] - 2026-12-25

### Added
- **Update notices for Sangi-omp and the `omp` CLI**: the app checks for both at startup and every six hours, and shows an "Update available" card with an **Update** button for each (a title-bar pill when the sidebar is closed). **Settings → Updates** shows both versions, checks on demand, and turns automatic checks off. `omp` is updated with its own `omp update`, so its release channel is respected, and idle sessions move to the new version by themselves.
- **New model picker**: recent models first, then every model grouped by provider, with multi-word search, arrow keys, context windows, and omp role tags. The star sets the model new sessions start on (also in **Settings → Accounts & Models**).
- Question cards support every field of omp's `ask` forms, including your own "Other" answer and yes/no cards.

### Changed
- **Permission modes now decide on omp's real approval requests.** `Ask` used to follow omp's own default, which runs every tool without asking. `Auto-edits` accepts file edits inside the workspace only, and plans are always yours to approve.
- `Plan` uses omp's native plan mode instead of instructions added to the prompt.
- Follow-ups and steering use omp's own queue, including attached images.
- `Rewind` branches the omp session at the chosen message, so the model forgets what came after it too.
- Shortcut labels show `Ctrl`, `Alt`, and `Shift` on Windows and Linux.

### Fixed
- Model and effort always show what omp actually switched to, and a failed switch says why.
- Reconnecting keeps the conversation, and a saved thread keeps its own model and effort.
- API errors and stopped turns are shown in the chat instead of ending silently.
- A message that could not be sent returns to the composer.
- The chat no longer jumps to the bottom while you read further up.
- Links in replies open in the browser instead of replacing the app.
- Shortcuts such as `Ctrl+W` and `Ctrl+K` reach the shell while the terminal has focus.
- Generated and edited thread titles appear in the sidebar, and CLIs that npm installed on Windows are detected.

## [0.1.1] - 2026-12-11

### Added
- **Automatic `omp` Prerequisite Checker & Installer**: On launch, Sangi-omp automatically checks whether a compatible Oh My Pi (`omp >= v19.0.0`) CLI is installed — skips immediately if present, or automatically downloads & installs `omp` via the official cross-platform installer (`https://omp.sh/install` / `install.ps1`) with live progress logs before booting your workspace.
- **One-Click `Install / Update omp`** button inside **Settings → Harness (`omp`)**.
- **One-Line Pre-Install Scripts** (`scripts/install.sh` for macOS/Linux, `scripts/install.ps1` for Windows) that verify/install compatible `omp` first before installing Sangi-omp.

## [0.1.0] - 2026-12-11

### Added
- **Native Rust + Tauri v2 Core**: Cross-platform desktop shell powered by Bun, React 19, TypeScript, Tailwind CSS v4, and Tokio.
- **Real `omp --mode rpc-ui` Engine**: Multi-tab parallel sessions with NDJSON framing, chunk reassembly, generation-guarded process lifecycle, native `set_session_name`, `--allow-home` handling, and live RPC inspector log.
- **Sangi-omp Brand Identity**: Custom 30° isometric 7-voxel emblem, Obsidian Dark & Alabaster Light themes, 5 live brand accents (`Ember`, `Amber`, `Jade`, `Cobalt`, `Mono`), and configurable animated voxel chat background watermark.
- **Auto-Detected Agents & Local LLMs**: One-click detection & OAuth login (`omp login`) for Claude (`anthropic`), OpenAI Codex (`openai-codex`), Google AI Ultra (`google-ai-ultra`), Antigravity CLI (`antigravity-cli`), GitHub Copilot (`github-copilot`), plus localhost probing and `~/.omp/agent/models.yml` editing for Ollama, LM Studio, llama.cpp, vLLM, and custom endpoints.
- **VS Code–Grade Git Source Control**: Staged/unstaged changes, per-file & batch staging/discard, unified & side-by-side split diffs, branch switcher/creator, pull/push/stash, commit log viewer, and parallel Git worktree sessions.
- **Integrated `sangi://shell` Terminal**: Cross-platform `portable-pty` + `xterm.js` multi-tab terminal with live in-place cursor/font/theme customization and **Send to Sangi**.
- **Claude Code & Antigravity Workflows**: Permission modes (`Ask`, `Plan`, `Auto-edits`, `Bypass`), per-turn checkpoints & rewind, image attachments, `@file` fuzzy mentions, `/` live slash commands, `!bash`, `⌥Enter` follow-up queue, Plan & Artifacts inspector, Global Command Palette (`⌘K`), and unified 6-tab Settings (`⌘,`) with MCP Servers, Skills (`SKILL.md`), `AGENTS.md`/`CLAUDE.md`, and Workflows.
- **Automated Test Suite**: 22 Rust backend unit + live `omp` roundtrip tests and 27 TypeScript frontend unit tests (212 assertions), including OAuth anti-spam state machine tests.
