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

## Change boundaries

Keep presentation in components and move testable decisions into library functions. For a new native command, update the Rust handler, command registration, TypeScript wrapper and payload types together. Test both success and cancellation. For platform-specific UI, retain a fallback on other systems.

Keep build output, local preferences, credentials and real session transcripts out of Git. Use fictional projects for documentation screenshots.
