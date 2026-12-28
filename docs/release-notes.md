# Sangi 1.1 — MCP Integrations and workspace continuity

**Connect your development tools.** In Settings → Project → MCP Integrations, choose Codex, Claude Code, Antigravity CLI (agy) or generic MCP. Copy the command or JSON and follow the [setup guide](mcp.md). Sharing is off by default. Start with read-only access.

**Follow work as it happens.** The bridge exposes 18 tools for open sessions, agent control, workflow dependencies, Git patches, chat artifacts and usage. Subscribe to `sangi://events` or use `wait_for_event` to track approvals, failures and completion. Keep the desktop open for MCP. Client support for subscriptions varies.

**Reconnect to active work.** A local worker keeps active OMP sessions and terminals alive across desktop restarts and compatible updates. To stop everything, choose Profile → Stop all and quit. A reboot or sign-out can interrupt work. Background work may continue to incur provider charges.

**Reopen a conversation with its settings.** Sangi remembers each saved chat’s model, effort and permission mode on this device, including Bypass. Switch to Ask before closing if you want prompts next time. Older versions may not have saved those selections.

## Upgrading from 1.0

Finish active work before installing this update. Existing 1.0 processes cannot transfer into the new worker. Your saved conversations are separate from running processes.

## Choose a download

| Platform | Package |
| --- | --- |
| Windows x64 | `setup.exe` for your account or `.msi` for all users |
| macOS | `aarch64.dmg` for Apple Silicon or `x64.dmg` for Intel |
| Linux x64 | AppImage, DEB or RPM |

The packages are unsigned. Compare your download with the SHA-256 digest in `SHA256SUMS`. When upgrading, finish active work first and use the same installer type as before.

## Before you start

Sangi installs Oh My Pi (OMP) if it’s missing. Sangi uses OMP for sessions and delegation and disables automatic OMP extension discovery, including when resuming a session. Review workflows that relied on those extensions. Project instructions, model providers and configured MCP servers are separate.

The built-in browser is Windows-only. Windows upgrade routing was tested offline. A live installer upgrade and fresh sign-in on every platform remain unverified.

[Quick start](guide.md) · [Security](../SECURITY.md) · [Full changelog](../CHANGELOG.md)
