# Sangi-omj *(sangi oh meri jaan)*

Cross-platform **Rust** desktop UI (Tauri v2) for **Oh My Pi (`omp`)** combining **Claude Code's workflow** with **Vercel Design Language (Geist / Geist Mono)**.

## Architecture

- **Rust Core (`src-tauri/`)**
  - `src/omp.rs` — Cross-platform async `omp --mode rpc-ui` process manager (NDJSON over stdio, frame reassembly, binary auto-discovery on macOS/Windows/Linux, clean shutdown)
  - `src/sessions.rs` — Native reader for persisted `omp` JSONL session trees (`~/.omp/agent/sessions`)
  - `src/workspace.rs` — `.gitignore`-aware fast file search (`@file` mentions), file preview reader, and live `git status` / unified diff engine
  - `src/terminal.rs` — Cross-platform `portable-pty` shell backend powering the integrated terminal drawer (`⌘J`)
- **Frontend (`src/`)**
  - React 19 + TypeScript + Tailwind CSS v4 + Geist / Geist Mono
  - Full Dark & Light Vercel monochrome themes
  - Streaming Markdown, collapsible Thinking blocks, structured Tool-Call cards with inline diffs, live interactive `extension_ui_request` cards (`confirm`, `select`, `input`, `ask` forms), dynamic `/` slash command palette from `omp`, `@file` autocomplete, searchable model & thinking-effort switchers, and right-side Changes / Files / Session telemetry inspector.

## Development

```bash
bun install
bun run tauri:dev
```

## Production Cross-Platform Builds

```bash
bun run tauri:build
```

Produces native installers for your target OS (`.dmg` / `.app` on macOS, `.msi` / `.exe` on Windows, `.AppImage` / `.deb` on Linux).
