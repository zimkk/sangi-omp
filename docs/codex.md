# Connect Codex to Sangi

Available in the next-release build. Sangi serves open project sessions to local MCP clients through its own executable. Keep the Sangi window open. Closing it disconnects MCP even when the background workspace keeps running.

## Pair once

1. Open a chat at the root of the project you want to share. In **Settings → Project → Codex access**, select **Read only**.
2. Copy the generated command and run it in PowerShell. This registers the local Sangi executable under the name `sangi` in Codex. It starts in stdio mode and opens no second window. You can check the registration with `codex mcp get sangi`.
3. Open a new Codex session. Try the following request.

> Use Sangi to list my shared projects. Find the game project and tell me which sessions need my attention. Do not send prompts.

4. For hands-on work, select **Development** in Sangi. Try a small workflow.

> Ask Sangi to review inventory saving and loading in parallel, then summarize the two reports in a dependent step. Wait for an event and tell me if I need to approve anything.

Sangi shows approval requests in the relevant session. The bridge cannot approve requests. New workflows use Ask. Existing chats retain their permission mode. The bridge refuses prompts, redirects and reconnects in Bypass. Stopping a running task is still possible.

## What is shared

The setting persists per project and defaults to Off. All local clients running as your OS user can use this bridge for enabled projects. The client name in Recent MCP activity is self-reported. Enable access only for trusted projects and clients. A client may send results to its model provider.

Only open sessions in the exact shared folder qualify. Sessions with extra folders and separate worktree paths are excluded. Read access includes conversation text, Git patches, tool outputs, attached screenshots and reported usage. These may contain sensitive material. There is no arbitrary file reader, shell tool, permission switch or approval endpoint.

Set access to **Off** to revoke future calls. Work already dispatched may continue. To remove the Codex registration, run `codex mcp remove sangi`. Repeat setup if the executable moves.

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
| `send_prompt`, `send_feedback` | Queue a follow-up or steer the current run |
| `redirect_agent`, `cancel_agent` | Redirect or stop one OMP agent by ID. A finished agent's follow-up goes to its lead. |
| `resume_session`, `cancel_task` | Reconnect a disconnected saved chat or request a stop for the lead and agents |
| `start_orchestration` | Start an Ask-mode workflow in the selected folder |

A workflow takes a project, goal and up to 12 ordered tasks. Each task has a unique name, task text and an array of earlier names in `after`. Use an empty array for independent tasks. Sangi translates dependencies into the same instructions it uses for UI workflows. Execution depends on the lead model and OMP's task tool.

Use the returned session ID to follow progress. Re-list sessions after a tab is reused. If a call times out, check status before resending to avoid duplicate work.
