# Changelog

All notable changes to **Sangi-omp** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
