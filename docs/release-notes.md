# Sangi 1.3.1 — Reliable recovery for long chats

**Reopen long chats with screenshots.** Sangi now asks OMP for one page of history at a time. Repeated requests for the same chat share one read. If the workspace misses events, Sangi can recover the affected chats without reloading every open session.

**Reconnect without sending the same images twice.** Sangi keeps chat text and pending work in the workspace and reloads large saved tool screenshots from OMP. This update leaves your saved histories and image files in place.

If a session stopped with the 128 MiB RPC output error, update Sangi and reopen the saved conversation. Use an up-to-date OMP engine for paged history. Work that already stopped may need a new prompt.

[Quick start](guide.md) · [MCP tools and permissions](mcp.md)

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
