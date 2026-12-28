# Repository map

[Setup and verification](../CONTRIBUTING.md) · [Release process](releasing.md)

## Follow a session

The React workspace starts in [App.tsx](../src/App.tsx). Components read session state from [useAppStore](../src/store/useAppStore.tsx). The [TypeScript bridge](../src/lib/tauri.ts) invokes commands registered in [lib.rs](../src-tauri/src/lib.rs). The [OMP adapter](../src-tauri/src/omp.rs) starts the engine in RPC UI mode with extension discovery disabled. Events carry progress back to the UI.

OMP handles model access and delegated tasks. Sangi manages the desktop windows, terminal processes and project views. The Windows browser is a separate webview. See [Security](../SECURITY.md) for local storage and permissions.

| Area | Location | Start here |
| --- | --- | --- |
| Workspace | [src/components](../src/components) | Sidebar, TitleBar, Composer, AgentStrip and FlowView |
| State | [src/store](../src/store) | Session lifecycle, layout and browser state |
| Logic | [src/lib](../src/lib) | Session grouping, status, flow planning and the native bridge |
| Contracts | [src/types](../src/types) | OMP events and shared payloads |
| Tests | [src/__tests__](../src/__tests__) | Bun tests for frontend behavior |
| Native host | [src-tauri/src](../src-tauri/src) | Rust commands, project files, Git, terminal and browser |
| Packaging | [src-tauri](../src-tauri) | Tauri configuration, platform overrides, capabilities and icons |
| Distribution | [scripts](../scripts) | Installer scripts and bundle input checks |
| Automation | [.github/workflows](../.github/workflows) | CI, platform builds and draft release preparation |

## Workspace lifetime

The [desktop bridge](../src/lib/workspaceHost.ts) connects to a [local worker](../src-tauri/src/host.rs) before mounting the workspace. The worker owns OMP stdin, readers, session files and PTY handles. The desktop owns browser windows and short-lived login terminals. Windows runs the worker from a separate copy of the Sangi binary, allowing the installer to replace the desktop executable.

The [transport](../src-tauri/src/host/transport.rs) uses local named pipes on Windows and Unix sockets elsewhere. A desktop lock prevents two clients from consuming the same stream. The worker keeps tab state in memory across a clean detach and journals events after the last rendered sequence. It retains up to 128 KiB of recent output per terminal. High-volume progress events can be dropped under pressure, prompting the client to refresh session history.

Keep the v1 protocol compatible when changing an event or snapshot. A newer desktop may be talking to an older worker. Test both a clean reconnect and explicit shutdown. The opt-in Rust test `host::transport::tests::two_engines_and_shell` needs a local OMP binary and Node. It uses temporary profiles, offline OMP commands and a real shell.

## Local MCP clients

The [setup formatter](../src/lib/mcpSetup.ts) takes executable and workspace paths from the desktop and generates commands or JSON. The [stdio server](../src-tauri/src/host/mcp.rs) handles protocol discovery in a separate process. It sends a ticket to the existing worker for each call. Only the attached desktop can claim that ticket and run the [project-scoped action](../src/lib/mcp.ts). Timeouts and detach invalidate pending tickets. The bridge never takes the desktop lease.

The event feed keeps up to 128 transitions in memory. Resource subscriptions and the waiting tool use the same cursor. See [MCP Integrations](mcp.md) for sharing rules, client setup and limitations.

## Change boundaries

Keep presentation in components and move testable decisions into library functions. For a new native command, update the Rust handler, command registration, TypeScript wrapper and payload types together. Test both success and cancellation. For platform-specific UI, retain a fallback on other systems.

Keep build output, local preferences, credentials and real session transcripts out of Git. Use fictional projects for documentation screenshots.
