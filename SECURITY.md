# Security Policy

## What Sangi Stores and Allows

Sangi runs on your computer and has no server of its own. What you send to a model goes to that model's provider.

**MCP access** is off by default. Sharing a project exposes chats, tool results, screenshots, patches and usage to local clients under your OS account. Development access can trigger billable work and changes under the session’s permissions. Permission control is disabled by default. Include Bypass lets local clients turn off tool approvals for a session and send work to it. That mode can persist after access is revoked. Review [setup and revocation](docs/mcp.md) before enabling it.

**Saved permissions** persist locally with the session ID, file path, project folder, model and effort. Reopening a matching chat can restore Bypass. Switch to Ask before closing a session if you want prompts next time. Deleting a saved session in Sangi removes its stored preferences.

**Background work** can continue with your OS account's permissions after the window closes. This includes model usage and commands authorized by a Bypass session. Use **Profile → Stop all and quit** to end the workspace. The local worker uses a per-run credential in your app data directory. Keep that directory private. Chat handoff state and recent terminal output stay in worker memory. OMP may still save its normal session files.

- **Provider sign-ins**: The engine (`omp`) runs the sign-in and stores it, by default in `~/.omp/agent/`. Its page opens in the browser that you choose. In Sangi's own browser, a sign-in page is private: it has no cookies of other pages, keeps none, and agents cannot read or use it. A key that you paste is sent to its provider to check it, where the provider allows that, and goes to the same store, and so does the key of a server that you add. Sangi keeps no copy of either. The engine encrypts a new store when your system's credential store is available; otherwise sign-ins stay unencrypted.
- **Secrets you type into Sangi are saved as plain text**: environment overrides in Sangi's own settings, keys that you write into the engine's `models.yml` yourself, and MCP server variables in `mcp.json`. Keys of servers that you added with Sangi 1.2.0 or earlier are in `models.yml` too, by default in `~/.omp/agent/`, until you remove the server. The MCP servers of a project are in its `.omp/mcp.json`, so do not commit that file with secrets in it.
- **Permission modes** decide what the session's agent asks for. New sessions start in `Ask`, unless you change the default.
  - `Ask` confirms file edits, commands, and starting agents. `Plan` does not change files, but the agent can still use the built-in browser. `Auto-edits` accepts file edits inside the session's folder and confirms the rest. `Bypass` runs everything without asking.
  - Once you approve starting agents, the engine's agents edit files and run commands without asking again, except in `Plan`.
  - This is not a sandbox: what an agent runs has your user account's rights.
- **Agent execution** uses OMP with automatic extension discovery disabled. Explicitly configured MCP servers, skills and project instructions still apply. Review them before trusting a project.
- **Built-in browser** (Windows and macOS): it keeps its own cookies and sign-ins, apart from your usual browser and shared by all sessions. On macOS 13 it forgets them when Sangi closes.
  - Before an agent uses a site you are asked, except in `Bypass`. On a site you allow, it acts with the account that is signed in there.
  - Pages served by this computer (`localhost`) and the project's own files need no permission. An agent cannot open other local files by their address; if a page leads to one you are asked, except in `Bypass`. Downloads are blocked while an agent uses the page.
  - In **Settings → General** you can turn the browser off for agents, take back sites you always allow, and clear its data.
- **Project files**: the file viewer only reads files that are really inside the project. Saving refuses paths that lead out of it, but follows symbolic links that are in it.
- **Deleting sessions** only removes session files inside the engine's sessions folder, with the chats of their agents. It cannot be undone.
- **Project memory** is off by default. Its notes are plain text and go to the provider of every new session in that project, so keep secrets out of them.
- **Updates**: At startup and every six hours, Sangi asks GitHub for its own new version and the engine asks its own update server. You can turn this off in **Settings → Updates**. If the engine is missing, Sangi installs it with the script from `omp.sh`.
- **Sangi's installers are not signed.** They are downloaded over HTTPS from this repository's releases, and neither the updater nor the install scripts check a signature or checksum. When release checksums are available, compare your download with the published SHA-256 digest. This detects differences but does not authenticate the publisher.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Report them privately at:
https://github.com/zimkk/sangi-omp/security/advisories/new

If that form is not available to you, open a bug report that only asks for a private way to get in touch, without any details.

Include:
1. A clear description of the vulnerability and potential impact.
2. Minimal steps to reproduce, with your OS and the Sangi and engine versions from **Settings → Updates**.
3. Any suggested fix or mitigation if known.

We aim to acknowledge reports within 48 hours and release a fix promptly once verified.
