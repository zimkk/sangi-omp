# Security Policy

## Local-First Security Architecture

Sangi-omp is designed as a local-first native desktop client for Oh My Pi (`omp`):

- **Zero credential storage in Sangi-omp**: OAuth tokens and API credentials remain inside `omp`'s own encrypted credential vault (`~/.omp/agent/`). Sangi-omp spawns `omp login` in a local PTY and never proxies or uploads credentials.
- **Workspace path sandboxing**: File reads and writes initiated from the UI are canonicalized and verified to stay within the active workspace root.
- **Session deletion confinement**: Deleting saved sessions is strictly confined to the `~/.omp/agent/sessions` directory tree to prevent path traversal.
- **Permission modes**: Tool confirmations honor explicit user permission modes (`Ask`, `Plan`, `Auto-edits`, `Bypass`), defaulting to `Ask`.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately via GitHub Security Advisories at:
https://github.com/zimkk/sangi-omp/security/advisories/new

Include:
1. A clear description of the vulnerability and potential impact.
2. Minimal steps to reproduce (OS, `omp --version`, and Sangi-omp commit/version).
3. Any suggested fix or mitigation if known.

We aim to acknowledge reports within 48 hours and release a fix promptly once verified.
