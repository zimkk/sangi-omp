# Sangi

A desktop workspace for coding with [Oh My Pi](https://omp.sh/). Keep conversations together by project, delegate work to agents, and review changes beside your code.

[Download the latest release](https://github.com/zimkk/sangi-omp/releases/latest) · [Quick start](docs/guide.md) · [Changes](CHANGELOG.md) · [Contribute](CONTRIBUTING.md)

![Project history, a conversation and an active team in Sangi](docs/images/sangi-desktop.png)

*Sangi 1.0 with sample projects and simulated agent activity.*

## From a question to a reviewed change

1. **Open a project.** Start a chat in a folder or resume a conversation from the sidebar. Search across projects without expanding each one.
2. **Plan the work.** Mention files with `@` or ask Sangi to trace a feature. Choose **Orchestrations → New orchestration** to [plan in chat](docs/guide.md#delegate-a-review), build a flow by hand or start right away.
3. **Follow the agents.** Expand a session in the sidebar and select an agent to see its work. Active agents stay visible as the team grows. The overflow menu keeps the conversation in view.
4. **Check the result.** Run tests in the terminal, inspect the Git diff in **Changes**, and preview a local site in the built-in browser on Windows and macOS.

![Agent status cubes and overflow menu](docs/images/cube-row.png)

## Get started

Choose a package from the [releases page](https://github.com/zimkk/sangi-omp/releases). For upgrades, use the same package type you installed previously.

| Platform | Package |
| --- | --- |
| Windows x64 | `setup.exe` for your account or `.msi` for all users |
| macOS 13.3 or newer | `.dmg` for Apple Silicon (aarch64) or Intel (x64) |
| Linux x64 | AppImage, Debian package or RPM |

Current builds are not signed by a registered developer. On a Mac the first launch is blocked until you allow it, as [the Mac steps](docs/guide.md#install-on-a-mac) show. Review the [security notes](SECURITY.md) before installing. On first launch Sangi checks for OMP and installs it if missing. Open **Settings → Accounts & Models** to connect a provider or local model server.

New sessions default to **Ask**. Commands run with your operating system permissions. Review requests before approving them, especially when delegating to other agents.

[Connect Codex, Claude Code, agy or a generic MCP client](docs/mcp.md) to monitor shared projects, follow events and delegate tasks. To let a client change a single chat’s permission mode, turn on **Permission control** under **Settings → Project → MCP Integrations**. It starts off, even for previously shared projects.

## Build and contribute

Sangi uses React, TypeScript, Tauri and Rust. With Bun, Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) in place, run these commands from the repository root.

~~~sh
bun install --frozen-lockfile
bun run tauri:dev
~~~

[Repository map](docs/architecture.md) · [Development and tests](CONTRIBUTING.md) · [Release checklist](docs/releasing.md) · [Report a bug](https://github.com/zimkk/sangi-omp/issues/new/choose)

Created by [Hassan “zimkk” Nazir](https://github.com/zimkk). Released under the [MIT license](LICENSE).
