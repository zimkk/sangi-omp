# Sangi 1.0

Sangi’s first stable release brings project conversations, parallel OMP agents, Git review and terminals together in one desktop workspace.

![Sangi 1.0 with sample projects and simulated agent activity](images/sangi-desktop.png)

## What’s new

**Pick up where you left off.** Conversations live under their projects. Search older sessions or jump straight to an active run. Set a display name on first launch or use the profile menu later.

**Follow a whole team in one row.** Open Orchestrations to divide a task into steps. Each agent has a name and a colored Sangi cube. Open an agent to see its progress or search the overflow menu on larger teams.

**Keep the code in view.** Windows puts tabs and window controls on one line. Hide the sidebar, check the diff in Changes and tuck the terminal away while a test or development server continues running.

## Choose a download

| Platform | Package |
| --- | --- |
| Windows x64 | `setup.exe` for your account or `.msi` for all users |
| macOS | `aarch64.dmg` for Apple Silicon or `x64.dmg` for Intel |
| Linux x64 | AppImage, DEB or RPM |

The packages are unsigned. Compare your download with the SHA-256 digest in `SHA256SUMS`. When upgrading, finish active work first and use the same installer type as before.

## Before you start

Sangi installs Oh My Pi (OMP) if it’s missing. Sangi uses OMP for sessions and delegation and disables automatic OMP extension discovery, including when resuming a session. Review workflows that relied on those extensions. Project instructions, model providers and configured MCP servers are separate.

The built-in browser is Windows-only. We checked workspace migration from 0.6.0 with sample data. End-to-end installer upgrades, fresh provider sign-in and physical window dragging remain unverified.

[Quick start](guide.md) · [Security](../SECURITY.md) · [Full changelog](../CHANGELOG.md)
