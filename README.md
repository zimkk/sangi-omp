# Sangi-omp

Cross-platform **Rust** desktop workspace (Tauri v2 + Bun) for **Oh My Pi (`omp`)** with an Obsidian & Ember isometric voxel identity, multi-tab parallel `omp --mode rpc-ui` sessions, VS Code–grade Git Source Control, native PTY terminals, OAuth subscriptions, and local LLM auto-discovery.

## Features

### Claude Code + Oh My Pi (`omp --mode rpc-ui`)
- **Multi-Tab Parallel Sessions (`⌘T` / `⌘W`)** — Run multiple independent `omp --mode rpc-ui` agents concurrently with live streaming & approval indicators.
- **Git Worktree Sessions (`+ Worktree`)** — Spin up isolated branch worktrees and launch dedicated parallel agent tabs without working-tree conflicts.
- **Permission Modes (`⇧Tab`)** — Cycle `Ask`, `Plan` (read-only planning), `Auto-edits`, and `YOLO` directly in the composer.
- **Checkpoints & Rewind** — Automatic per-turn checkpoints with one-click rewind back into the composer.
- **Image Paste (`⌘V`) & Drag-and-Drop** — Attach screenshots and images inline in prompts.
- **Session Management** — Pin, inline-rename (`/rename`), search, delete, export to Markdown, and import external sessions (`--from-claude`, `--from-codex`, `--from-agy`).
- **Control Center (`⌘M`)** — Full management for **MCP Servers** (project/user + import from `~/.claude.json`), **Skills & Rules** (browse/create `SKILL.md`, inline `AGENTS.md`/`CLAUDE.md` editor), **Git Worktrees**, **OMP Model Roles & Presets** (`smol`, `slow`, `plan`, `preset`, `/usage`), **Long-Term Memory & Jobs**, and **Reusable Workflows**.

### VS Code–Grade Source Control (`Git` Inspector)
- **Staged vs. Unstaged Changes** with per-file and batch Stage (`+`), Unstage (`-`), and Discard (`↩`).
- **Branch Switcher & Creator**, **Pull / Push**, **Stash / Pop**, **Commit Box (`⌘Enter`)** + **AI Commit (`/commit`)**.
- **Recent Commits Log** — Click any commit to inspect its full patch diff.
- **Unified & Side-by-Side Split Diff Viewer** with line numbers and addition/deletion counts.

### Antigravity-Inspired Power Features
- **Global Command Palette (`⌘K`)** — Fuzzy search actions, workspaces, sessions, `omp` slash commands, models, workflows, and `@file` mentions.
- **Plan & Artifacts Inspector** — Live interactive Todo checklist + Markdown Artifacts viewer/editor (`PLAN.md`, `TODO.md`, `AGENTS.md`, `.omp/artifacts/*.md`) with **Approve & Run**.
- **Prompt Follow-up Queue (`⌥Enter`)** — Queue follow-up instructions while the agent streams, or steer immediately (`Enter`).
- **Multi-Terminal PTY Drawer (`⌘J`)** — Multiple native shell tabs (`portable-pty` + `xterm.js`) with **Send to Agent** for instant error diagnosis.

## Development & Packaging

```bash
bun install
bun run tauri:dev    # launch desktop app in dev mode
bun run tauri:build  # build native installers (.dmg, .msi/.exe, .AppImage/.deb)
```
