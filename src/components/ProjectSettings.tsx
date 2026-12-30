import React, { useCallback, useEffect, useState } from "react";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { CLIENTS, setupFor, type Client, type McpSetup } from "../lib/mcpSetup";
import { activity } from "../lib/mcp";
import { projectKey } from "../lib/projects";
import { useApp } from "../store/useAppStore";
import {
  getProjectInstructions,
  getProjectMemory,
  updateProjectMemory,
  writeWorkspaceFile,
} from "../lib/tauri";
import { baseName } from "../lib/format";
import { isImeKey, isMod, takeKey } from "../lib/input";
import type { ProjectInstructions } from "../types/omp";
import { SettingCard, SettingRow, ToggleSwitch } from "./SettingsModal";

const BUTTON =
  "inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-body transition-colors disabled:opacity-40";
const ICON_BUTTON =
  "flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)]";
const FIELD =
  "w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body leading-relaxed text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]";
const DRAFT_PROMPT =
  "Look through this project and write its instructions file for coding agents: what it is, how to build, run and test it, and the conventions that are not obvious from the code. Keep it under 60 lines. Write it to ";

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

function Instructions({ root }: { root: string }) {
  const { sendPrompt, connectionStatus, ompState, setSettingsOpen } = useApp();
  const [saved, setSaved] = useState<ProjectInstructions | null>(null);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    let current = true;
    setSaved(null);
    setStatus(null);
    getProjectInstructions(root).then(
      (file) => {
        if (!current) return;
        setSaved(file);
        setDraft(file.content);
      },
      (err) => current && setStatus({ text: message(err), error: true })
    );
    return () => {
      current = false;
    };
  }, [root]);

  const changed = saved !== null && draft !== saved.content;
  const save = async () => {
    if (!saved) return;
    try {
      await writeWorkspaceFile(root, saved.path, draft);
      setSaved({ ...saved, content: draft, exists: true });
      setStatus({ text: "Saved. New sessions use it." });
    } catch (err) {
      setStatus({ text: message(err), error: true });
    }
  };

  return (
    <SettingCard
      title="Instructions"
      description="Every session in this project reads these first: how to build and test, conventions, what to leave alone."
    >
      <div className="p-4">
        <textarea
          aria-label="Project instructions"
          value={draft}
          disabled={!saved}
          onChange={(e) => {
            setDraft(e.target.value);
            setStatus(null);
          }}
          onKeyDown={(e) => {
            if (isMod(e) && e.key.toLowerCase() === "s") {
              e.preventDefault();
              if (changed) void save();
            }
          }}
          rows={9}
          spellCheck={false}
          placeholder={"Run the tests with `npm test` before you finish.\nNever edit files in vendor/."}
          className={`${FIELD} resize-y`}
        />
        <div className="mt-2.5 flex items-center gap-2">
          <span
            role="status"
            className={`min-w-0 flex-1 truncate text-caption ${
              status?.error ? "text-[var(--status-red)]" : "text-[var(--text-muted)]"
            }`}
          >
            {status?.text ??
              (saved ? `${saved.exists ? "Kept in" : "Will be saved to"} ${saved.path}` : "Loading…")}
          </span>
          {saved && !saved.exists && !draft && (
            <button
              type="button"
              disabled={connectionStatus !== "ready" || Boolean(ompState.isStreaming)}
              onClick={() => {
                setSettingsOpen(false);
                void sendPrompt(`${DRAFT_PROMPT}${saved.path}.`);
              }}
              className={`${BUTTON} text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]`}
            >
              Ask Sangi to write them
            </button>
          )}
          <button
            type="button"
            disabled={!changed}
            onClick={() => void save()}
            className={`${BUTTON} bg-[var(--accent-bg)] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]`}
          >
            Save
          </button>
        </div>
      </div>
    </SettingCard>
  );
}

function Memory({ root, onRestartNeeded }: { root: string; onRestartNeeded: () => void }) {
  const { settings, project, updateProject } = useApp();
  const { profile } = settings;
  const [items, setItems] = useState<string[]>([]);
  const [adding, setAdding] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const on = Boolean(project.memory);

  const load = useCallback(
    () => getProjectMemory(root, profile).then(setItems, (err) => setError(message(err))),
    [profile, root]
  );
  useEffect(() => void load(), [load]);

  const change = async (old: string | null, next: string | null) => {
    try {
      setItems(await updateProjectMemory(root, profile, old, next));
      setError(null);
      return true;
    } catch (err) {
      setError(message(err));
      void getProjectMemory(root, profile).then(setItems, () => {});
      return false;
    }
  };

  const add = async () => {
    if (adding.trim() && (await change(null, adding))) setAdding("");
  };

  return (
    <SettingCard>
      <SettingRow
        title="Memory"
        description="Sangi notes what it learns here and gives it to the next sessions of this project, worktrees included. It may also save reusable skills. Kept on this computer."
        control={
          <ToggleSwitch
            label="Project memory"
            checked={on}
            onChange={(memory) => {
              updateProject(root, { memory });
              onRestartNeeded();
            }}
          />
        }
      />
      {(on || items.length > 0) && (
        <div className="p-2">
          {!on && (
            <p className="px-2 pb-2 text-caption text-[var(--text-muted)]">
              Memory is off here. Turn it on to give these to new sessions.
            </p>
          )}
          {on && (
            <div className="flex items-center gap-2 px-2 pt-1 pb-2">
              <input
                type="text"
                aria-label="Something to remember"
                value={adding}
                onChange={(e) => setAdding(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !isImeKey(e) && void add()}
                placeholder="Add something to remember"
                className={FIELD}
              />
              <button
                type="button"
                disabled={!adding.trim()}
                onClick={() => void add()}
                className={`${BUTTON} shrink-0 text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]`}
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={1.7} />
                Add
              </button>
            </div>
          )}
          {error && <p className="px-2 pb-2 text-caption text-[var(--status-red)]">{error}</p>}
          <ul className="space-y-0.5">
            {items.map((item) => (
              <li
                key={item}
                className="group flex items-start gap-2 rounded-lg px-2 py-1.5 text-body leading-relaxed text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
              >
                {editing === item ? (
                  <textarea
                    autoFocus
                    aria-label="Edit memory"
                    defaultValue={item}
                    rows={2}
                    onKeyDown={(e) => {
                      if (isImeKey(e)) return;
                      if (e.key === "Escape") {
                        takeKey(e);
                        setEditing(null);
                      }
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        e.currentTarget.blur();
                      }
                    }}
                    onBlur={(e) => {
                      const next = e.currentTarget.value.trim();
                      setEditing(null);
                      if (next && next !== item) void change(item, next);
                    }}
                    className={FIELD}
                  />
                ) : (
                  <>
                    <span className="min-w-0 flex-1 break-words">{item}</span>
                    <span className="flex shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                      <button
                        type="button"
                        aria-label="Edit"
                        onClick={() => setEditing(item)}
                        className={`${ICON_BUTTON} hover:text-[var(--text-primary)]`}
                      >
                        <Pencil className="h-3 w-3" strokeWidth={1.65} />
                      </button>
                      <button
                        type="button"
                        aria-label="Forget"
                        onClick={() => void change(item, null)}
                        className={`${ICON_BUTTON} hover:text-[var(--status-red)]`}
                      >
                        <Trash2 className="h-3 w-3" strokeWidth={1.65} />
                      </button>
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
          {on && items.length === 0 && (
            <p className="flex items-center gap-1.5 px-2 py-2 text-caption text-[var(--text-muted)]">
              <Check className="h-3 w-3" />
              Nothing yet. Ask Sangi to remember something, or add it here.
            </p>
          )}
        </div>
      )}
    </SettingCard>
  );
}

function McpIntegrations({ root }: { root: string }) {
  const { project, updateProject } = useApp();
  const recent = React.useSyncExternalStore(activity.subscribe, activity.read);
  const [client, setClient] = useState<Client>("Codex");
  const [setup, setSetup] = useState<McpSetup>();
  const [failed, setFailed] = useState("");
  const [copied, setCopied] = useState(false);
  const mode = project.mcp ?? "off";
  const command = setup ? setupFor(client, setup) : "";
  const generic = client === "Generic MCP";
  const calls = recent.filter(a => !a.project || a.project === projectKey(root)).slice(0, 8);
  useEffect(() => {
    if (mode === "off") return;
    setFailed("");
    void invoke<McpSetup>("mcp_setup").then(setSetup).catch((err) => setFailed(message(err)));
  }, [mode]);
  return (
    <SettingCard title="MCP Integrations" description="Share open chats, patches and tool results with local MCP clients on your account.">
      <SettingRow title="Project access" description={mode === "develop"
        ? "Clients can send prompts, start runs and stop work."
        : "Sessions with extra folders are excluded."}
        control={<select aria-label="MCP project access" className={FIELD} value={mode}
          onChange={e => updateProject(root, { mcp: e.target.value as typeof mode, mcpPermissions: "off" })}>
          <option value="off">Off</option>
          <option value="read">Read only</option>
          <option value="develop">Development</option>
        </select>} />
      {mode === "develop" && (
        <SettingRow title="Permission control"
          description={project.mcpPermissions === "bypass"
            ? "Local clients can enable Bypass and send prompts without tool approvals. The session remembers its mode."
            : "Let local clients switch individual chats to Ask, Plan or Auto-edits. Pending requests still need you."}
          control={<select aria-label="MCP permission control" className={FIELD} value={project.mcpPermissions ?? "off"}
            onChange={e => updateProject(root, { mcpPermissions: e.target.value as typeof project.mcpPermissions })}>
            <option value="off">Off</option>
            <option value="standard">Standard</option>
            <option value="bypass">Include Bypass</option>
          </select>} />
      )}
      {mode !== "off" && <div className="space-y-2 px-4 pb-4 text-caption text-[var(--text-muted)]">
        <div className="flex items-center justify-between gap-2">
          <select aria-label="MCP client" className={FIELD + " max-w-44"} value={client}
            onChange={e => { setClient(e.target.value as Client); setCopied(false); }}>
            {CLIENTS.map(name => <option key={name}>{name}</option>)}
          </select>
          <button className={BUTTON + " hover:bg-[var(--bg-surface-hover)]"} disabled={!command}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(command);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              } catch {
                document.getElementById("mcp-config")?.focus();
              }
            }}>{copied ? "Copied" : generic ? "Copy JSON" : "Copy command"}</button>
        </div>
        {failed ? <p role="alert">{failed}</p> : <>
          <p>{generic ? "Merge the sangi entry into your client’s MCP servers. Use stdio transport."
            : "Run once in " + (setup?.windows ? "PowerShell" : "your terminal") + ", then open a new " + client + " session."} Keep Sangi open.</p>
          <textarea id="mcp-config" readOnly rows={generic ? 7 : 3} value={command}
            onFocus={e => e.target.select()} aria-label={client + " setup"} className={FIELD + " resize-y font-mono text-caption"} />
        </>}
        <details>
          <summary className="cursor-pointer">Recent MCP activity</summary>
          {calls.map((a,i) =>
            <div key={i} className="mt-1 truncate">{new Date(a.at).toLocaleTimeString()} · {a.client} · {a.name}{a.mode && ` → ${a.mode}`}{a.failed ? " (failed)" : ""}</div>)}
          {!calls.length && <p>No calls yet</p>}
        </details>
      </div>}
    </SettingCard>
  );
}

/** Settings of the project the active session belongs to. */
export function ProjectSettingsPanel({ onRestartNeeded }: { onRestartNeeded: () => void }) {
  const { activeTab, project, updateProject } = useApp();
  const root = activeTab.projectRoot ?? activeTab.cwd;

  return (
    <>
      <div>
        <div className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">{baseName(root)}</div>
        <div className="mt-0.5 truncate text-caption text-[var(--text-muted)]" title={root}>
          {root}
        </div>
      </div>
      <Instructions root={root} />
      <McpIntegrations root={root} />
      <Memory root={root} onRestartNeeded={onRestartNeeded} />
      <SettingCard>
        <SettingRow
          title="Start sessions in a worktree"
          description="Each new session gets its own copy of the last commit, which you review and merge from the board. Needs git."
          control={
            <ToggleSwitch
              label="Start sessions in a worktree"
              checked={Boolean(project.worktree)}
              onChange={(worktree) => updateProject(root, { worktree })}
            />
          }
        />
      </SettingCard>
    </>
  );
}
