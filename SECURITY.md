# Security Policy

## What Sangi Stores and Allows

Sangi runs on your computer and has no server of its own. What you send to a model goes to that model's provider.

- **Provider sign-ins**: Sangi runs `omp login` in a local terminal, and the engine (`omp`) stores the sign-in, by default in `~/.omp/agent/`. Sangi does not read or upload it. The engine encrypts a new store when your system's credential store is available; otherwise sign-ins stay unencrypted.
- **Secrets you type into Sangi are saved as plain text**: environment overrides in Sangi's own settings, API keys in `~/.omp/agent/models.yml`, and MCP server variables in `mcp.json`. A project's is `.omp/mcp.json`, so do not commit it with secrets in it.
- **Permission modes** decide what the session's agent asks for. New sessions start in `Ask`, unless you change the default.
  - `Ask` confirms file edits, commands, and starting agents. `Plan` does not change files, but the agent can still use the built-in browser. `Auto-edits` accepts file edits inside the session's folder and confirms the rest. `Bypass` runs everything without asking.
  - Once you approve starting agents, the engine's agents edit files and run commands without asking again, except in `Plan`.
  - This is not a sandbox: what an agent runs has your user account's rights.
- **Agents in other programs** (`codex`, `claude`, `agy`) use that program's own sign-in, which Sangi does not read, and its own safety rules. Sangi passes on the permission mode: read-only in `Plan`, no restrictions in `Bypass`. In `Ask` and `Auto-edits` they can edit the project's files. `codex` and `agy` can ask you in Sangi; `claude` never asks there, and what its mode does not allow is refused.
- **Built-in browser** (Windows): it keeps its own cookies and sign-ins, apart from your usual browser and shared by all sessions.
  - Before an agent uses a site you are asked, except in `Bypass`. On a site you allow, it acts with the account that is signed in there.
  - Pages served by this computer (`localhost`) and the project's own files need no permission. An agent cannot open other local files by their address; if a page leads to one you are asked, except in `Bypass`. Downloads are blocked while an agent uses the page.
  - In **Settings → General** you can turn the browser off for agents, take back sites you always allow, and clear its data.
- **Project files**: the file viewer only reads files that are really inside the project. Saving refuses paths that lead out of it, but follows symbolic links that are in it.
- **Deleting sessions** only removes session files inside the engine's sessions folder, with the chats of their agents. It cannot be undone.
- **Project memory** is off by default. Its notes are plain text and go to the provider of every new session in that project, so keep secrets out of them.
- **Updates**: At startup and every six hours, Sangi asks GitHub for its own new version and the engine asks its own update server. You can turn this off in **Settings → Updates**. If the engine is missing, Sangi installs it with the script from `omp.sh`.
- **Sangi's installers are not signed.** They are downloaded over HTTPS from this repository's releases, and neither the updater nor the install scripts check a signature or checksum. To check a file yourself, compare it with the SHA-256 on the release page.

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
