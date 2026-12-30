# Sangi 1.2.0 — MCP session permissions

Change the permission mode of a single Sangi chat from Codex, Claude Code, agy or another local MCP client. The new `set_permission_mode` tool supports Ask, Plan, Auto-edits and Bypass. It leaves other chats and your new-chat defaults alone.

## Enable it for a project

1. Open **Settings → Project → MCP Integrations** and set project access to **Development**.
2. Choose **Standard** under **Permission control** for Ask, Plan and Auto-edits. Choose **Include Bypass** only if you trust all local clients with project access.
3. Reconnect your MCP client to discover all 19 tools. Use `list_sessions` to find the chat, then check its mode with `get_status` or follow permission events.

**Permission control starts off**, including on previously shared projects. Pending approvals still need a response in Sangi. Switch into or out of Plan between turns. Bypass allows tools to run without asking and can persist after access is revoked. Switch the chat back to Ask first if you want approval prompts again.

[Read the MCP setup guide and examples](mcp.md)

## Upgrading

Keep your existing MCP registration if the executable and workspace paths are unchanged. Keep Sangi open while using MCP. If you are upgrading from 1.0, finish active work first because those processes cannot transfer to the background worker.

## Choose a download

| Platform | Package |
| --- | --- |
| Windows x64 | `setup.exe` for your account or `.msi` for all users |
| macOS 13.3 or newer | `aarch64.dmg` for Apple Silicon or `x64.dmg` for Intel |
| Linux x64 | AppImage, DEB or RPM |

The packages are not signed by a registered developer. macOS blocks the first launch: open **System Settings → Privacy & Security** and choose **Open Anyway**. If it calls the app damaged, run `xattr -dr com.apple.quarantine /Applications/Sangi-omp.app` in Terminal. [The Mac steps](guide.md#install-on-a-mac) explain both. macOS can ask for permissions again after an update.

Compare your download with the SHA-256 digest in `SHA256SUMS`. When upgrading, finish active work first and use the same installer type as before.

## Before you start

Sangi installs Oh My Pi (OMP) if it’s missing. Sangi uses OMP for sessions and delegation and disables automatic OMP extension discovery, including when resuming a session. Review workflows that relied on those extensions. Project instructions, model providers and configured MCP servers are separate.

The built-in browser of 1.2.0 is Windows-only. The next release also has it on macOS. Windows upgrade routing was tested offline. A live installer upgrade and fresh sign-in on every platform remain unverified.

[Quick start](guide.md) · [Security](../SECURITY.md) · [Full changelog](../CHANGELOG.md)
