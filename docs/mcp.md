# MCP Integrations

Use Codex, Claude Code, Antigravity CLI (agy), or a generic local MCP client to monitor Sangi and delegate work. Sangi runs the bridge through its own executable over standard input and output (stdio). Keep Sangi open. Closing the desktop disconnects MCP even if background sessions continue.

## Upgrading from 1.1

Keep the existing registration if the executable and workspace paths are unchanged. Restart the MCP connection or open a new client session to refresh the tool list. Sangi 1.2.0 exposes 19 tools, including `set_permission_mode`. If you still see 18, check the registered executable path and reconnect.

## Connect a client

1. Open a chat at the project root in Sangi. Go to **Settings → Project → MCP Integrations** and select **Read only**.
2. Choose your client and copy its setup. For a CLI, run the command once in PowerShell on Windows or a terminal on macOS or Linux. Use the generated paths from Sangi. The examples below use placeholders.
3. Open a fresh client session and verify the connection. Ask it to list shared projects and open sessions.
4. To delegate, switch **Project access** to **Development**. This grants access to local clients for this folder. The client picker changes the setup instructions only.

| Client | Registration pattern | Check | Remove |
| --- | --- | --- | --- |
| Codex | `codex mcp add sangi -- '<executable>' --mcp '<workspace>'` | `codex mcp get sangi` | `codex mcp remove sangi` |
| Claude Code | `claude mcp add --scope user --transport stdio sangi -- '<executable>' --mcp '<workspace>'` | `claude mcp get sangi` | `claude mcp remove --scope user sangi` |
| Antigravity CLI | `agy mcp add sangi -- '<executable>' --mcp '<workspace>'` | `agy mcp list` or `/mcp` | `agy mcp remove sangi` |
| Generic MCP | Copy JSON and merge the `sangi` entry under `mcpServers` | List tools and call `list_projects` | Remove only the `sangi` entry |

Claude Code registration is user-scoped. If a client already has a server called `sangi`, check its existing configuration before replacing it. On Windows the command may include the PowerShell call operator `&` and an absolute CLI path. If a client uses a different JSON schema, choose stdio and copy the executable into its command field and the two arguments into separate argument fields. Preserve the rest of its configuration.

## Try it

> Use Sangi to list my shared projects. Find my game project and tell me which sessions need attention. Do not send prompts.

> Ask Sangi to review inventory saving and loading in parallel, then summarize both reports in a dependent step. Wait for an event and tell me if I need to approve anything.

Sangi shows approval requests in the relevant session. The bridge cannot approve requests. New workflows use Ask. Existing chats retain their permission mode. By default, the bridge refuses prompts, redirects and reconnects in Bypass. Stopping a running task is still possible.

## Change a session’s permission mode

Starting in Sangi 1.2.0, open **Settings → Project → MCP Integrations**, set **Project access → Development** and choose **Permission control**. The default is **Off**, including for previously shared projects.

| Permission control | What local clients can do |
| --- | --- |
| Off | Leave permission choices to the desktop user |
| Standard | Switch to Ask, Plan or Auto-edits, including switching out of Bypass |
| Include Bypass | Also enable Bypass and send prompts, redirect agents or reconnect while in Bypass |

Get the exact session ID with `list_sessions`. Call `set_permission_mode` with these arguments, replacing the example ID.

```json
{"session":"<session ID>","mode":"auto"}
```

| Mode | Behavior |
| --- | --- |
| `ask` | Request approval for edits, shell commands and starting agents. |
| `plan` | Enter OMP’s read-only planning mode. |
| `auto` | Accept file edits in the workspace. Other actions still require approval. |
| `bypass` | Run tools without asking. Requires **Include Bypass**. |

For a successful switch from Ask to Auto-edits, the result looks like this.

```json
{"session":"<session ID>","previous":"ask","mode":"auto"}
```

Call `get_status` with the same session ID and check its `mode` field. The legacy `permission` field reports `auto_edits` for Auto-edits and `yolo` for Bypass. The event feed reports changes as `permission:ask`, `permission:plan`, `permission:auto` or `permission:bypass`. A mode change does not indicate task completion. You can review recent calls in **MCP Integrations → Recent MCP activity**.

To return to Ask, call `set_permission_mode` again with the same session ID and `"mode":"ask"`.

The target must be connected. Resolve pending requests in Sangi before switching. Enter or leave Plan between turns. A change affects future requests in that chat and persists when the chat is saved. It does not change new-chat defaults or undo work already running.

**Include Bypass** applies to all local clients with project access. Use it only if you trust those clients. Switch the chat back to Ask before revoking permission control if you want prompts again. Changing project access resets permission control to Off without changing saved chat modes.

## What is shared

The setting persists per project and defaults to Off. All local clients running as your OS user can use this bridge for enabled projects. The client name in Recent MCP activity is self-reported. Enable access only for trusted projects and clients. A client may send results to its model provider.

Only open sessions in the exact shared folder qualify. Sessions with extra folders and separate worktree paths are excluded. Read access includes conversation text, Git patches, tool outputs, attached screenshots and reported usage. These may contain sensitive material. There is no arbitrary file reader, shell tool or endpoint for answering pending approvals.

Set access to **Off** to revoke future calls. Work already dispatched may continue. Use the removal command above to unregister a client. Repeat setup if the executable moves.

## Event handling

Subscribe to `sangi://events` and read it after each `notifications/resources/updated` notification. Deduplicate by cursor. For clients using only tools, call `get_events`, then `wait_for_event` with the returned numeric `after` cursor. It wakes on a change or returns after 12 seconds. Reuse the new cursor even for an empty response. A reset means the client should refresh session status. The last 128 transitions are kept in memory.

Check the session ID and kind before acting. Events include working, approval_required, failed, completed, connection changes and agent status. Completion means the turn ended. Check messages and test results before treating the task as successful. A subscription does not start a new Codex turn or wake a closed client.

## Tools

| Tools | Scope |
| --- | --- |
| `list_projects`, `list_sessions`, `get_status` | Shared folders, opaque session IDs, current model, latest tool, activity and pending requests |
| `list_agents`, `get_usage` | Agent progress, concurrent sessions and OMP-reported cost and tokens. Session totals may already include agent work. |
| `get_events`, `wait_for_event` | Cursor-based event history and waiting |
| `read_messages`, `get_changes` | Recent chat text and the current Git patch |
| `list_artifacts`, `read_artifact` | Tool results, patches and supported images already attached to a tool call |
| `set_permission_mode` | Switch one shared session using `session` and `mode` with explicit project permission control |
| `send_prompt`, `send_feedback` | Queue a follow-up or steer the current run |
| `redirect_agent`, `cancel_agent` | Redirect or stop one OMP agent by ID. A finished agent's follow-up goes to its lead. |
| `resume_session`, `cancel_task` | Reconnect a disconnected saved chat or request a stop for the lead and agents |
| `start_orchestration` | Start an Ask-mode workflow in the selected folder |

A workflow takes a project, goal and up to 12 ordered tasks. Each task has a unique name, task text and an array of earlier names in `after`. Use an empty array for independent tasks. Sangi translates dependencies into the same instructions it uses for UI workflows. Execution depends on the lead model and OMP's task tool.

Use the returned session ID to follow progress. Re-list sessions after a tab is reused. If a call times out, check status before resending to avoid duplicate work.
