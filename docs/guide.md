# Your first project in Sangi

[Overview](../README.md) · [Permissions and data](../SECURITY.md)

## Set up a session

1. Enter a display name or skip personalization. Open the profile menu at the lower left to change it later.
2. Open **Settings → Accounts & Models**. Use **Sign in** for an OMP provider. For a local model, start your server first and choose it from the detected servers or enter its address and model.
3. Select a project folder, start a new chat and choose a model. Keep **Ask** selected for your first session.
4. Try a question you can check against the repository.

> Find where the app starts, list the files involved, and explain how to run its tests. Leave the files unchanged.

## Delegate a review

Open **Orchestrations** to plan work. For a parallel review you can also ask in chat.

> Use two agents in parallel. Ask one to review project navigation and the other to check keyboard shortcuts. Have each cite the files it inspected. Summarize the results without editing files.

Review the delegation request. Once authorized, child agents may run tools without another prompt. For edits to the same file, assign one writer or use separate Git worktrees.

Blue cubes indicate work in progress, amber indicates waiting, green indicates completion, red indicates failure and gray indicates a stopped agent. Hover for the status or open an agent for details. Use **+N more** for the rest of the team.

## Check the changes

Open **Changes** to inspect the diff. Run the project's test command in the terminal. Hiding the terminal leaves its processes running. Closing the shell ends them. On Windows, open a local development URL in the built-in browser and check the changed page.

## Useful shortcuts

| Action | Windows and Linux | macOS |
| --- | --- | --- |
| Command palette | Ctrl+K | ⌘K |
| Accounts & Models | Ctrl+M | ⌘M |
| Toggle sidebar | Ctrl+B | ⌘B |
| Toggle inspector | Ctrl+I | ⌘I |
| Toggle terminal | Ctrl+J | ⌘J |
| Browser | Ctrl+Shift+B on Windows | Unavailable |
| Settings | Ctrl+, | ⌘, |

## Troubleshooting

- **No models** — Check the selected provider in Accounts & Models. Confirm that a local server is running and its model is loaded.
- **Missing history** — Check the selected project and clear sidebar search. Expand older sessions with **Show more**.
- **Different behavior from the OMP CLI** — Sangi disables automatic OMP extension loading. Project instructions, skills and configured MCP servers are separate. Check the session's permission mode before retrying.
- **Updates** — Use **Settings → Updates** to check Sangi and OMP separately. Finish active work before restarting. For Debian and RPM installations, use the matching package from the release page.
