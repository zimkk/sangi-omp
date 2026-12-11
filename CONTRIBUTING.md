# Contributing to Sangi-omp

Thank you for your interest in contributing to **Sangi-omp**! We welcome bug reports, UX refinements, cross-platform fixes, and new `omp` harness integrations.

## Tech Stack

- **Backend**: Rust + Tauri v2 (`src-tauri/src/`)
- **Frontend**: React 19 + TypeScript + Tailwind CSS v4 (`src/`)
- **Toolchain**: **Bun** (please do not introduce `package-lock.json` or `yarn.lock`)

## Local Development Setup

```bash
git clone https://github.com/zimkk/sangi-omp.git
cd sangi-omp
bun install
bun run tauri:dev
```

## Project Layout

```text
sangi-omp/
├── src/
│   ├── components/         # UI components (TitleBar, Sidebar, MessageStream, Composer, InspectorDrawer, TerminalDrawer, SettingsModal)
│   ├── lib/                # Pure logic (authFlow, ompProtocol, format, brandThemes, tauri IPC bridge)
│   ├── store/              # Multi-tab session & omp RPC state (useAppStore)
│   ├── types/              # Shared TypeScript interfaces matching Rust serde payloads
│   └── __tests__/          # Bun unit test suites
└── src-tauri/
    └── src/
        ├── omp.rs          # Async `omp --mode rpc-ui` NDJSON process manager + live roundtrip test
        ├── providers.rs    # `omp models --json`, localhost LLM prober, models.yml editor, agent auto-detect
        ├── workspace.rs    # Sandboxed file ops + VS Code–grade Git & worktree engine
        ├── manage.rs       # MCP servers, SKILL.md, AGENTS.md/CLAUDE.md, workspace artifacts
        ├── sessions.rs     # Persisted `~/.omp/agent/sessions` tree reader & safe deletion
        └── terminal.rs     # Cross-platform `portable-pty` shell & `omp login` PTY manager
```

## Verification Checklist Before Opening a PR

All pull requests should pass every check with zero warnings:

```bash
# 1. Frontend unit tests
bun test

# 2. TypeScript typecheck & production bundle
bun run build

# 3. Rust compiler check & unit/integration tests
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --lib --manifest-path src-tauri/Cargo.toml
```

## Guidelines

- **Keep changes focused**: Small, single-purpose PRs are easier to review and merge.
- **Test new behavior**: Add unit tests in `src/__tests__/` for frontend logic and `#[cfg(test)]` modules for Rust commands.
- **Respect cross-platform support**: Avoid macOS-only shell assumptions; use Rust `std::path`, `portable-pty`, and `dirs` so macOS, Windows, and Linux stay first-class.
- **Never bypass `omp`**: Keep Sangi-omp a genuine native client of `omp --mode rpc-ui` and `omp`'s credential vault.
