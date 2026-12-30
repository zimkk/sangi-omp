# Sangi 1.3.0 — Orchestration planning, provider setup and macOS

**Plan in chat or build the steps yourself.** Open **Orchestrations → New orchestration**. Describe the goal and choose a planning chat, a manual flow or an immediate start. In the planning chat, Sangi draws steps beside the conversation. Edit them, undo changes and review dependencies before pressing **Run**.

**Follow a session from start to finish.** Expand a session in the sidebar to open an agent’s chat. Use Back and Forward to return to a board, plan or review. From a flow, answer questions, stop a run or retry a failed step. The board can reconnect a session or take you straight to its flow.

**Find a provider and choose your browser.** Accounts & Models lists 111 providers and can scan for existing accounts and local servers. Choose where to open sign-in pages and links. This update also fixes repeated Claude sign-in prompts.

**Use the built-in browser on macOS.** Sangi now requires macOS 13.3 or later. This release adds a native menu bar, Mac terminal shortcuts and improved trackpad navigation. Windows and Linux also receive fixes for stopping sessions and the processes they start.

[Orchestration guide](guide.md#delegate-a-review) · [Provider setup](guide.md#sign-in-to-a-provider) · [MCP tools and permissions](mcp.md)

## Upgrading

Use the same installer type as before. Finish important work first. If you have already connected an MCP client, keep the existing registration unless the executable or workspace path changes.

## Choose a download

| Platform | Package |
| --- | --- |
| Windows x64 | `setup.exe` for your account or `.msi` for all users |
| macOS 13.3 or newer | `aarch64.dmg` for Apple Silicon or `x64.dmg` for Intel |
| Linux x64 | AppImage, DEB or RPM |

These packages are not signed by a registered developer. Compare your download with the SHA-256 digest in `SHA256SUMS`. See the [Mac installation guide](guide.md#install-on-a-mac) for first launch.

## Before you start

Sangi installs Oh My Pi (OMP) if it’s missing. Sangi uses OMP for sessions and delegation and disables automatic OMP extension discovery, including when resuming a session. Review workflows that relied on those extensions. Project instructions, model providers and configured MCP servers are separate.

The built-in browser is available on Windows and macOS. Windows upgrade routing was tested offline. Live upgrades and provider sign-in have not been verified on every platform.

[Quick start](guide.md) · [Security](../SECURITY.md) · [Full changelog](../CHANGELOG.md)
