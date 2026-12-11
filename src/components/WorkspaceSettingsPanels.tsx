import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  Download,
  GitBranch,
  Play,
  Plus,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import {
  createSkill,
  deleteMcpServer,
  gitListWorktrees,
  gitRemoveWorktree,
  listInstructionDocs,
  listMcpServers,
  listSkills,
  saveMcpServer,
  writeWorkspaceFile,
} from "../lib/tauri";
import { parseExtraEnv } from "../lib/format";
import type { GitWorktreeInfo, InstructionDoc, McpServerEntry, SkillInfo } from "../types/omp";

export function McpSettingsPanel() {
  const { activeWorkspace, sendPrompt, setSettingsOpen } = useApp();
  const [mcpServers, setMcpServers] = useState<McpServerEntry[]>([]);
  const [mcpName, setMcpName] = useState("");
  const [mcpScope, setMcpScope] = useState<"project" | "user">("project");
  const [mcpTransport, setMcpTransport] = useState<"stdio" | "http">("stdio");
  const [mcpCommand, setMcpCommand] = useState("npx");
  const [mcpArgs, setMcpArgs] = useState("-y @modelcontextprotocol/server-filesystem .");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpEnv, setMcpEnv] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!activeWorkspace) return;
    setMcpServers(await listMcpServers(activeWorkspace));
  }, [activeWorkspace]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      await saveMcpServer(activeWorkspace, {
        name: mcpName.trim(),
        scope: mcpScope,
        transport: mcpTransport,
        command: mcpTransport === "stdio" ? mcpCommand.trim() : null,
        args:
          mcpTransport === "stdio"
            ? mcpArgs
                .trim()
                .split(/\s+/)
                .filter(Boolean)
            : [],
        url: mcpTransport === "http" ? mcpUrl.trim() : null,
        env: parseExtraEnv(mcpEnv),
        enabled: true,
      });
      setMcpName("");
      setMsg("Saved to mcp.json & reloading omp MCP runtime…");
      await refresh();
      void sendPrompt("/mcp reload");
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const runSlash = (cmd: string) => {
    setSettingsOpen(false);
    void sendPrompt(cmd);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-[12px] text-[var(--text-secondary)]">
          Manage Model Context Protocol servers across project, user, and Claude configs.
        </p>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => runSlash("/mcp list")}
            className="rounded-lg border border-[var(--border-default)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
          >
            /mcp list
          </button>
          <button
            type="button"
            onClick={() => runSlash("/mcp reload")}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-default)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
          >
            <RefreshCw className="h-3 w-3" />
            Reload
          </button>
        </div>
      </div>

      <form
        onSubmit={handleSave}
        className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4"
      >
        <div className="text-[12.5px] font-medium text-[var(--text-primary)]">Add MCP Server</div>
        <div className="grid grid-cols-3 gap-2">
          <input
            type="text"
            required
            value={mcpName}
            onChange={(e) => setMcpName(e.target.value)}
            placeholder="Name (e.g. github)"
            className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none"
          />
          <select
            value={mcpScope}
            onChange={(e) => setMcpScope(e.target.value as "project" | "user")}
            className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] outline-none"
          >
            <option value="project">Project (.omp/mcp.json)</option>
            <option value="user">User (~/.omp/agent/mcp.json)</option>
          </select>
          <select
            value={mcpTransport}
            onChange={(e) => setMcpTransport(e.target.value as "stdio" | "http")}
            className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] outline-none"
          >
            <option value="stdio">stdio command</option>
            <option value="http">HTTP / SSE URL</option>
          </select>
        </div>

        {mcpTransport === "stdio" ? (
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              value={mcpCommand}
              onChange={(e) => setMcpCommand(e.target.value)}
              placeholder="npx / bunx / uvx"
              className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none"
            />
            <input
              type="text"
              value={mcpArgs}
              onChange={(e) => setMcpArgs(e.target.value)}
              placeholder="Arguments separated by spaces"
              className="col-span-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none"
            />
          </div>
        ) : (
          <input
            type="url"
            value={mcpUrl}
            onChange={(e) => setMcpUrl(e.target.value)}
            placeholder="https://mcp.example.com/sse"
            className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none"
          />
        )}

        <input
          type="text"
          value={mcpEnv}
          onChange={(e) => setMcpEnv(e.target.value)}
          placeholder="Optional ENV (KEY=VALUE)"
          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text-primary)] outline-none"
        />

        <div className="flex items-center justify-between">
          <span className="font-mono text-[11px] text-[var(--text-muted)]">{msg || ""}</span>
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-bg)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <Plus className="h-3.5 w-3.5" />
            Save Server
          </button>
        </div>
      </form>

      <div className="space-y-2">
        {mcpServers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-muted)]">
            No MCP servers configured yet.
          </div>
        ) : (
          mcpServers.map((srv) => (
            <div
              key={`${srv.scope}-${srv.name}`}
              className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2.5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[12.5px] font-medium text-[var(--text-primary)]">
                    {srv.name}
                  </span>
                  <span className="rounded border border-[var(--border-subtle)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--text-muted)]">
                    {srv.scope}
                  </span>
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                  {srv.url || `${srv.command ?? ""} ${srv.args.join(" ")}`}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {srv.scope === "claude" ? (
                  <button
                    type="button"
                    onClick={async () => {
                      await saveMcpServer(activeWorkspace, {
                        name: srv.name,
                        scope: "user",
                        transport: srv.transport === "http" ? "http" : "stdio",
                        command: srv.command,
                        args: srv.args,
                        url: srv.url,
                        env: {},
                        enabled: true,
                      });
                      await refresh();
                      void sendPrompt("/mcp reload");
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-default)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                  >
                    <Download className="h-3 w-3" />
                    Import
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => runSlash(`/mcp test ${srv.name}`)}
                      className="rounded-lg border border-[var(--border-subtle)] px-2 py-1 font-mono text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      Test
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteMcpServer(activeWorkspace, srv.scope, srv.name);
                        await refresh();
                      }}
                      className="rounded-lg p-1.5 text-[var(--text-muted)] hover:text-[var(--status-red)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function SkillsSettingsPanel() {
  const { activeWorkspace, sendPrompt, setSettingsOpen } = useApp();
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [docs, setDocs] = useState<InstructionDoc[]>([]);
  const [selectedDoc, setSelectedDoc] = useState("AGENTS.md");
  const [docContent, setDocContent] = useState("");
  const [docSaved, setDocSaved] = useState(false);
  const [creating, setCreating] = useState(false);
  const [skillName, setSkillName] = useState("");
  const [skillDesc, setSkillDesc] = useState("");
  const [skillScope, setSkillScope] = useState<"project" | "user">("project");
  const [skillBody, setSkillBody] = useState("# Instructions\n\nDescribe when and how omp should use this skill.");

  const refresh = useCallback(async () => {
    if (!activeWorkspace) return;
    const [sk, ins] = await Promise.all([
      listSkills(activeWorkspace),
      listInstructionDocs(activeWorkspace),
    ]);
    setSkills(sk);
    setDocs(ins);
    const chosen = ins.find((d) => d.relativePath === selectedDoc) ?? ins[0];
    if (chosen) {
      setSelectedDoc(chosen.relativePath);
      setDocContent(chosen.content);
    }
  }, [activeWorkspace, selectedDoc]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4">
        <div className="mb-2.5 flex items-center justify-between">
          <div className="flex items-center gap-1">
            {docs.map((d) => (
              <button
                key={d.relativePath}
                type="button"
                onClick={() => {
                  setSelectedDoc(d.relativePath);
                  setDocContent(d.content);
                }}
                className={`rounded-md px-2.5 py-1 font-mono text-[11.5px] transition ${
                  selectedDoc === d.relativePath
                    ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {d.name}
                {!d.exists && <span className="ml-1 opacity-50">(new)</span>}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setSettingsOpen(false);
                void sendPrompt("/init");
              }}
              className="rounded-lg border border-[var(--border-default)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
            >
              Generate /init
            </button>
            <button
              type="button"
              onClick={async () => {
                await writeWorkspaceFile(activeWorkspace, selectedDoc, docContent);
                setDocSaved(true);
                setTimeout(() => setDocSaved(false), 1500);
                await refresh();
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-bg)] px-3 py-1 text-[11.5px] font-medium text-[var(--accent-fg)]"
            >
              {docSaved ? <Check className="h-3 w-3" /> : <Save className="h-3 w-3" />}
              {docSaved ? "Saved" : "Save"}
            </button>
          </div>
        </div>

        <textarea
          rows={7}
          value={docContent}
          onChange={(e) => setDocContent(e.target.value)}
          placeholder={`Write repository instructions for ${selectedDoc}…`}
          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-3 font-mono text-[12px] leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
        />
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[12.5px] font-medium text-[var(--text-primary)]">
            Installed Skills ({skills.length})
          </span>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-bg)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--accent-fg)]"
          >
            <Plus className="h-3.5 w-3.5" />
            New Skill
          </button>
        </div>

        {creating && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!skillName.trim()) return;
              await createSkill(activeWorkspace, skillScope, skillName, skillDesc, skillBody);
              setSkillName("");
              setSkillDesc("");
              setCreating(false);
              await refresh();
            }}
            className="mb-3 space-y-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3.5"
          >
            <div className="grid grid-cols-3 gap-2">
              <input
                type="text"
                required
                value={skillName}
                onChange={(e) => setSkillName(e.target.value)}
                placeholder="skill-slug"
                className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)]"
              />
              <input
                type="text"
                required
                value={skillDesc}
                onChange={(e) => setSkillDesc(e.target.value)}
                placeholder="Description"
                className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)]"
              />
              <select
                value={skillScope}
                onChange={(e) => setSkillScope(e.target.value as "project" | "user")}
                className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)]"
              >
                <option value="project">Project (.omp/skills)</option>
                <option value="user">Global (~/.omp/agent/skills)</option>
              </select>
            </div>
            <textarea
              rows={4}
              value={skillBody}
              onChange={(e) => setSkillBody(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-2.5 font-mono text-[11.5px] text-[var(--text-primary)]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="rounded-lg border border-[var(--border-default)] px-2.5 py-1 text-[11.5px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[var(--accent-bg)] px-3 py-1 text-[11.5px] font-medium text-[var(--accent-fg)]"
              >
                Create SKILL.md
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {skills.map((sk) => (
            <div
              key={sk.path}
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[12px] font-medium text-[var(--text-primary)]">
                  {sk.name}
                </span>
                <span className="rounded border border-[var(--border-subtle)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--text-muted)]">
                  {sk.scope}
                </span>
              </div>
              <p className="mt-1 line-clamp-2 text-[11.5px] text-[var(--text-muted)]">
                {sk.description}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function WorktreesSettingsPanel() {
  const { activeWorkspace, createWorktreeAndOpenTab, openNewTab, setSettingsOpen } = useApp();
  const [worktrees, setWorktrees] = useState<GitWorktreeInfo[]>([]);
  const [branch, setBranch] = useState("");
  const [msg, setMsg] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!activeWorkspace) return;
    try {
      setWorktrees(await gitListWorktrees(activeWorkspace));
    } catch {
      setWorktrees([]);
    }
  }, [activeWorkspace]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="space-y-4">
      <p className="text-[12px] text-[var(--text-secondary)]">
        Spin up isolated git worktrees to run parallel omp agents on separate branches without file conflicts.
      </p>

      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!branch.trim()) return;
          setMsg(null);
          try {
            const p = await createWorktreeAndOpenTab(branch.trim());
            setBranch("");
            setMsg(`Created & opened tab: ${p}`);
            await refresh();
          } catch (err) {
            setMsg(err instanceof Error ? err.message : String(err));
          }
        }}
        className="flex gap-2"
      >
        <input
          type="text"
          value={branch}
          onChange={(e) => setBranch(e.target.value)}
          placeholder="New branch name (e.g. feat/refactor)"
          className="flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none"
        />
        <button
          type="submit"
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-bg)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--accent-fg)]"
        >
          <GitBranch className="h-3.5 w-3.5" />
          Create & Open Tab
        </button>
      </form>

      {msg && (
        <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 font-mono text-[11.5px] text-[var(--text-secondary)]">
          {msg}
        </div>
      )}

      <div className="space-y-2">
        {worktrees.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-muted)]">
            No git worktrees found (open a git repository first).
          </div>
        ) : (
          worktrees.map((wt) => (
            <div
              key={wt.path}
              className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2.5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <GitBranch className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <span className="font-mono text-[12.5px] font-medium text-[var(--text-primary)]">
                    {wt.branch || "detached"}
                  </span>
                  {wt.head && (
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      {wt.head}
                    </span>
                  )}
                  {wt.isMain && (
                    <span className="rounded border border-[var(--border-subtle)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--text-muted)]">
                      main
                    </span>
                  )}
                </div>
                <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-muted)]">
                  {wt.path}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    void openNewTab(wt.path, {
                      title: wt.branch ? `wt: ${wt.branch}` : "worktree",
                      isWorktree: !wt.isMain,
                    });
                  }}
                  className="rounded-lg border border-[var(--border-default)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                >
                  Open Tab
                </button>
                {!wt.isMain && (
                  <button
                    type="button"
                    onClick={async () => {
                      await gitRemoveWorktree(activeWorkspace, wt.path, false);
                      await refresh();
                    }}
                    className="rounded-lg p-1.5 text-[var(--text-muted)] hover:text-[var(--status-red)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function MemoryWorkflowsPanel() {
  const { workflows, addWorkflow, deleteWorkflow, sendPrompt, setSettingsOpen, importExternalSession } =
    useApp();
  const [wfName, setWfName] = useState("");
  const [wfDesc, setWfDesc] = useState("");
  const [wfPrompt, setWfPrompt] = useState("");

  const runSlash = (cmd: string) => {
    setSettingsOpen(false);
    void sendPrompt(cmd);
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2">
        {[
          { title: "Memory Stats", desc: "Backend status & memory counts", cmd: "/memory stats" },
          { title: "View Memory Payload", desc: "Inspect injected memory context", cmd: "/memory view" },
          { title: "Consolidate Memory", desc: "Run memory consolidation sync", cmd: "/memory sync" },
          { title: "Mental Models", desc: "View learned project mental models", cmd: "/memory mm list" },
          { title: "Background Jobs", desc: "Inspect running proc:// jobs", cmd: "/jobs full" },
          { title: "Active Tools", desc: "List built-in, MCP & plugin tools", cmd: "/tools" },
        ].map((item) => (
          <button
            key={item.cmd}
            type="button"
            onClick={() => runSlash(item.cmd)}
            className="flex flex-col items-start rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-left transition hover:border-[var(--border-default)]"
          >
            <div className="flex w-full items-center justify-between">
              <span className="text-[12.5px] font-medium text-[var(--text-primary)]">
                {item.title}
              </span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">{item.cmd}</span>
            </div>
            <span className="mt-0.5 text-[11px] text-[var(--text-muted)]">{item.desc}</span>
          </button>
        ))}
      </div>

      {/* External session importers */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4">
        <div className="mb-1 text-[12.5px] font-medium text-[var(--text-primary)]">
          Import External Agent Sessions
        </div>
        <p className="mb-3 text-[11.5px] text-[var(--text-muted)]">
          Pull conversations from Claude Code, OpenAI Codex, or Antigravity CLI into a new Sangi-omj tab.
        </p>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { id: "claude", label: "Claude Code", flag: "--from-claude" },
              { id: "codex", label: "OpenAI Codex", flag: "--from-codex" },
              { id: "agy", label: "Antigravity CLI", flag: "--from-agy" },
            ] as const
          ).map((src) => (
            <button
              key={src.id}
              type="button"
              onClick={() => {
                setSettingsOpen(false);
                void importExternalSession(src.id);
              }}
              className="flex flex-col items-start rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] p-2.5 text-left hover:bg-[var(--bg-surface-hover)]"
            >
              <span className="text-[12px] font-medium text-[var(--text-primary)]">
                {src.label}
              </span>
              <span className="font-mono text-[10px] text-[var(--text-muted)]">{src.flag}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Reusable Prompt Workflows */}
      <div className="space-y-2.5">
        <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
          Reusable Workflows ({workflows.length})
        </div>

        <div className="space-y-1.5">
          {workflows.map((wf) => (
            <div
              key={wf.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2.5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <span className="text-[12.5px] font-medium text-[var(--text-primary)]">
                    {wf.name}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                  {wf.description}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => runSlash(wf.prompt)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-fg)]"
                >
                  <Play className="h-3 w-3" />
                  Run
                </button>
                {!wf.builtin && (
                  <button
                    type="button"
                    onClick={() => deleteWorkflow(wf.id)}
                    className="rounded-lg p-1.5 text-[var(--text-muted)] hover:text-[var(--status-red)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!wfName.trim() || !wfPrompt.trim()) return;
            addWorkflow({
              name: wfName.trim(),
              description: wfDesc.trim() || "Custom workflow",
              prompt: wfPrompt.trim(),
            });
            setWfName("");
            setWfDesc("");
            setWfPrompt("");
          }}
          className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5"
        >
          <div className="text-[12px] font-medium text-[var(--text-primary)]">
            Create Custom Workflow
          </div>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={wfName}
              onChange={(e) => setWfName(e.target.value)}
              placeholder="Workflow name"
              className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)]"
            />
            <input
              type="text"
              value={wfDesc}
              onChange={(e) => setWfDesc(e.target.value)}
              placeholder="Short description"
              className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)]"
            />
          </div>
          <textarea
            rows={3}
            value={wfPrompt}
            onChange={(e) => setWfPrompt(e.target.value)}
            placeholder="Prompt instructions to run when triggered…"
            className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-2.5 font-mono text-[11.5px] text-[var(--text-primary)]"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-bg)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--accent-fg)]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Workflow
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
