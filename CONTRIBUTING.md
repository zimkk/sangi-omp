# Contributing to Sangi

Thank you for your interest in contributing to **Sangi**! We welcome bug reports, UX refinements, cross-platform fixes, and new `omp` harness integrations.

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
│   ├── components/         # UI: chat, composer, sidebar, inspector, terminal, settings, board, flow designer, team, browser pane
│   ├── lib/                # Logic without UI: omp protocol, teams and flows, agents in other programs, browser tools, terminal links, Tauri bridge (tauri.ts)
│   ├── store/              # State: sessions (useAppStore), browser, agents in other programs, updates, layout, alerts
│   ├── types/              # Shared TypeScript interfaces matching Rust serde payloads
│   └── __tests__/          # Bun unit test suites
├── scripts/                # Install scripts, also built into the app, which updates itself with them
└── src-tauri/
    └── src/
        ├── lib.rs          # The commands the frontend can call, app start and exit
        ├── omp.rs          # Finds, installs, and runs `omp --mode rpc-ui`; live roundtrip test
        ├── frames.rs       # Joins large omp messages that arrive in parts
        ├── session_files.rs # Settings, team agents, and briefing handed to omp for a session
        ├── local_agents.rs # Agents in `codex`, `claude`, and `agy`
        ├── past_agents.rs  # Agents of saved sessions
        ├── sessions.rs     # Lists, deletes, and exports saved sessions
        ├── project.rs      # Project instructions and memory
        ├── providers.rs    # `omp models --json`, local LLM servers, models.yml, agent detection
        ├── workspace.rs    # Project files, Git, and worktrees
        ├── manage.rs       # MCP servers, SKILL.md, AGENTS.md/CLAUDE.md, artifacts
        ├── browser.rs      # Built-in browser (browser_windows.rs has the pages, Windows only)
        ├── terminal.rs     # Terminals and `omp login` (`portable-pty`)
        ├── updates.rs      # Updates of Sangi and the engine
        └── closing.rs      # Closing while minimised (Windows only)
```

## Verification Checklist Before Opening a PR

All pull requests should pass every check and add no new warnings (on macOS and Linux, `cargo check` already warns about unused code of the Windows-only browser):

```bash
# 1. Frontend unit tests
bun test

# 2. TypeScript typecheck & production bundle
bun run build

# 3. Rust compiler check & unit/integration tests
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --lib --manifest-path src-tauri/Cargo.toml
```

The live `omp` test is skipped, and still passes, when `omp` is not installed. If you change how Sangi talks to `omp`, run the tests on a computer that has it.

## Guidelines

- **Keep changes focused**: Small, single-purpose PRs are easier to review and merge.
- **Test new behavior**: Add unit tests in `src/__tests__/` for frontend logic and `#[cfg(test)]` modules for Rust commands.
- **Respect cross-platform support**: Avoid macOS-only shell assumptions; use Rust `std::path`, `portable-pty`, and `dirs` so macOS, Windows, and Linux stay first-class.
- **Keep `omp` as the engine**: a session always runs on `omp --mode rpc-ui`, with the sign-ins `omp` stores. Agents may also run in a provider's own program (`codex`, `claude`, `agy`), with that program's own sign-in. Never read, copy, or reuse credentials.
