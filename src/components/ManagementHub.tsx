import React, { useCallback, useEffect, useState } from "react";
import {
  BookOpen,
  Brain,
  Check,
  Download,
  GitBranch,
  KeyRound,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Save,
  Server,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { useApp, type ManagementTab } from "../store/useAppStore";
import { AccountsPanel } from "./AccountsPanel";
import { SangiVoxelLogo } from "./SangiLogo";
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

const TABS: Array<{ id: ManagementTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "accounts", label: "Accounts & Local LLMs", icon: KeyRound },
  { id: "mcp", label: "MCP Servers", icon: Server },
  { id: "skills", label: "Skills & Rules", icon: BookOpen },
  { id: "worktrees", label: "Worktrees", icon: GitBranch },
  { id: "models", label: "Models & Roles", icon: Layers },
  { id: "memory", label: "Memory & Jobs", icon: Brain },
  { id: "workflows", label: "Workflows & Import", icon: Zap },
];

export function ManagementHub() {
  const {
    managementTab,
    setManagementTab,
    setManagementOpen,
    activeWorkspace,
    sendPrompt,
    openNewTab,
    createWorktreeAndOpenTab,
    settings,
    updateSettings,
    reconnectOmp,
    workflows,
    addWorkflow,
    deleteWorkflow,
    importExternalSession,
  } = useApp();

  // MCP state
  const [mcpServers, setMcpServers] = useState<McpServerEntry[]>([]);
  const [mcpName, setMcpName] = useState("");
  const [mcpScope, setMcpScope] = useState<"project" | "user">("project");
  const [mcpTransport, setMcpTransport] = useState<"stdio" | "http">("stdio");
  const [mcpCommand, setMcpCommand] = useState("npx");
  const [mcpArgs, setMcpArgs] = useState("-y @modelcontextprotocol/server-filesystem .");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpEnv, setMcpEnv] = useState("");
  const [mcpMsg, setMcpMsg] = useState<string | null>(null);

  // Skills & Rules state
  const [skills, setSkills] = useState<SkillInfo[]>([]);
  const [docs, setDocs] = useState<InstructionDoc[]>([]);
  const [selectedDoc, setSelectedDoc] = useState<string>("AGENTS.md");
  const [docContent, setDocContent] = useState("");
  const [docSaved, setDocSaved] = useState(false);
  const [newSkillOpen, setNewSkillOpen] = useState(false);
  const [skillName, setSkillName] = useState("");
  const [skillDesc, setSkillDesc] = useState("");
  const [skillScope, setSkillScope] = useState<"project" | "user">("project");
  const [skillBody, setSkillBody] = useState("# Instructions\n\nDescribe when and how omp should use this skill.");

  // Worktrees state
  const [worktrees, setWorktrees] = useState<GitWorktreeInfo[]>([]);
  const [newBranch, setNewBranch] = useState("");
  const [wtMsg, setWtMsg] = useState<string | null>(null);

  // Role models state
  const [smolModel, setSmolModel] = useState(settings.smolModel);
  const [slowModel, setSlowModel] = useState(settings.slowModel);
  const [planModel, setPlanModel] = useState(settings.planModel);
  const [preset, setPreset] = useState(settings.preset);

  // New workflow state
  const [wfName, setWfName] = useState("");
  const [wfDesc, setWfDesc] = useState("");
  const [wfPrompt, setWfPrompt] = useState("");

  const refreshMcp = useCallback(async () => {
    if (!activeWorkspace) return;
    setMcpServers(await listMcpServers(activeWorkspace));
  }, [activeWorkspace]);

  const refreshSkillsAndDocs = useCallback(async () => {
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

  const refreshWorktrees = useCallback(async () => {
    if (!activeWorkspace) return;
    try {
      setWorktrees(await gitListWorktrees(activeWorkspace));
    } catch {
      setWorktrees([]);
    }
  }, [activeWorkspace]);

  useEffect(() => {
    if (managementTab === "mcp") void refreshMcp();
    if (managementTab === "skills") void refreshSkillsAndDocs();
    if (managementTab === "worktrees") void refreshWorktrees();
  }, [managementTab, refreshMcp, refreshSkillsAndDocs, refreshWorktrees]);

  const handleSaveMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    setMcpMsg(null);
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
      setMcpMsg("Saved to mcp.json. Reloading omp MCP runtime…");
      await refreshMcp();
      void sendPrompt("/mcp reload");
    } catch (err) {
      setMcpMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleImportClaudeMcp = async (srv: McpServerEntry) => {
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
    await refreshMcp();
    setMcpMsg(`Imported "${srv.name}" into ~/.omp/agent/mcp.json`);
    void sendPrompt("/mcp reload");
  };

  const handleSaveDoc = async () => {
    if (!activeWorkspace || !selectedDoc) return;
    await writeWorkspaceFile(activeWorkspace, selectedDoc, docContent);
    setDocSaved(true);
    setTimeout(() => setDocSaved(false), 1600);
    await refreshSkillsAndDocs();
  };

  const handleCreateSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!skillName.trim()) return;
    await createSkill(activeWorkspace, skillScope, skillName, skillDesc, skillBody);
    setSkillName("");
    setSkillDesc("");
    setNewSkillOpen(false);
    await refreshSkillsAndDocs();
  };

  const handleCreateWt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranch.trim()) return;
    setWtMsg(null);
    try {
      const path = await createWorktreeAndOpenTab(newBranch.trim());
      setNewBranch("");
      setWtMsg(`Created worktree & opened tab: ${path}`);
      await refreshWorktrees();
    } catch (err) {
      setWtMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveRoles = async () => {
    updateSettings({
      ...settings,
      smolModel: smolModel.trim(),
      slowModel: slowModel.trim(),
      planModel: planModel.trim(),
      preset: preset.trim(),
    });
    await reconnectOmp();
  };

  const runSlashAndClose = (cmd: string) => {
    setManagementOpen(false);
    void sendPrompt(cmd);
  };

  return (
    <div
      onClick={() => setManagementOpen(false)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-5 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex h-[82vh] w-full max-w-[960px] overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] shadow-2xl"
      >
        {/* Left Navigation Rail */}
        <div className="flex w-52 shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
          <div className="flex items-center gap-2 px-2 pb-3">
            <SangiVoxelLogo className="h-5 w-5 shrink-0" />
            <div>
              <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                Sangi Control
              </div>
              <div className="text-[10.5px] text-[var(--text-muted)]">
                omp · local · git
              </div>
            </div>
          </div>

          <nav className="space-y-0.5">
            {TABS.map((t) => {
              const Icon = t.icon;
              const active = managementTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setManagementTab(t.id)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] font-medium transition ${
                    active
                      ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60 hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="mt-auto border-t border-[var(--border-subtle)] pt-3">
            <button
              type="button"
              onClick={() => runSlashAndClose("/plugins list")}
              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-left font-mono text-[11px] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-[var(--text-primary)]"
            >
              /plugins list
            </button>
          </div>
        </div>

        {/* Main Content Pane */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">
              {TABS.find((t) => t.id === managementTab)?.label}
            </h2>
            <button
              type="button"
              onClick={() => setManagementOpen(false)}
              className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-5 text-[12.5px]">
            {/* 0. ACCOUNTS, SUBSCRIPTIONS & LOCAL LLMS */}
            {managementTab === "accounts" && <AccountsPanel />}

            {/* 1. MCP SERVERS */}
            {managementTab === "mcp" && (
              <div className="space-y-5">
                <div className="flex items-center justify-between">
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Configure Model Context Protocol servers for this project or globally across omp.
                  </p>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => runSlashAndClose("/mcp list")}
                      className="rounded-md border border-[var(--border-default)] px-2.5 py-1 font-mono text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      /mcp list
                    </button>
                    <button
                      type="button"
                      onClick={() => runSlashAndClose("/mcp reload")}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Reload
                    </button>
                  </div>
                </div>

                {/* Add server form */}
                <form
                  onSubmit={handleSaveMcp}
                  className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4"
                >
                  <div className="font-medium text-[var(--text-primary)]">Add MCP Server</div>
                  <div className="grid grid-cols-3 gap-2.5">
                    <input
                      type="text"
                      required
                      value={mcpName}
                      onChange={(e) => setMcpName(e.target.value)}
                      placeholder="Server name (e.g. github)"
                      className="rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none"
                    />
                    <select
                      value={mcpScope}
                      onChange={(e) => setMcpScope(e.target.value as "project" | "user")}
                      className="rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] outline-none"
                    >
                      <option value="project">Project (.omp/mcp.json)</option>
                      <option value="user">User (~/.omp/agent/mcp.json)</option>
                    </select>
                    <select
                      value={mcpTransport}
                      onChange={(e) => setMcpTransport(e.target.value as "stdio" | "http")}
                      className="rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)] outline-none"
                    >
                      <option value="stdio">stdio command</option>
                      <option value="http">HTTP / SSE URL</option>
                    </select>
                  </div>

                  {mcpTransport === "stdio" ? (
                    <div className="grid grid-cols-3 gap-2.5">
                      <input
                        type="text"
                        value={mcpCommand}
                        onChange={(e) => setMcpCommand(e.target.value)}
                        placeholder="Command (npx, uvx, bunx)"
                        className="rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none"
                      />
                      <input
                        type="text"
                        value={mcpArgs}
                        onChange={(e) => setMcpArgs(e.target.value)}
                        placeholder="Arguments separated by space"
                        className="col-span-2 rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none"
                      />
                    </div>
                  ) : (
                    <input
                      type="url"
                      value={mcpUrl}
                      onChange={(e) => setMcpUrl(e.target.value)}
                      placeholder="https://mcp.example.com/sse"
                      className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none"
                    />
                  )}

                  <input
                    type="text"
                    value={mcpEnv}
                    onChange={(e) => setMcpEnv(e.target.value)}
                    placeholder="Optional ENV (KEY=VALUE)"
                    className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text-primary)] outline-none"
                  />

                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] text-[var(--text-muted)]">
                      {mcpMsg || ""}
                    </span>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-bg)] px-3 py-1.5 text-[12px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Save server
                    </button>
                  </div>
                </form>

                {/* Configured servers list */}
                <div className="space-y-2">
                  {mcpServers.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-muted)]">
                      No MCP servers found in `.omp/mcp.json`, `~/.omp/agent/mcp.json`, or `~/.claude.json`.
                    </div>
                  ) : (
                    mcpServers.map((srv) => (
                      <div
                        key={`${srv.scope}-${srv.name}`}
                        className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-medium text-[var(--text-primary)]">
                              {srv.name}
                            </span>
                            <span className="rounded border border-[var(--border-subtle)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--text-muted)]">
                              {srv.scope}
                            </span>
                            <span className="rounded border border-[var(--border-subtle)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--text-muted)]">
                              {srv.transport}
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
                              onClick={() => void handleImportClaudeMcp(srv)}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] px-2 py-1 text-[11px] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                            >
                              <Download className="h-3 w-3" />
                              Import to OMP
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => runSlashAndClose(`/mcp test ${srv.name}`)}
                                className="rounded-md border border-[var(--border-subtle)] px-2 py-1 font-mono text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                              >
                                Test
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await deleteMcpServer(activeWorkspace, srv.scope, srv.name);
                                  await refreshMcp();
                                }}
                                className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--status-red-bg)] hover:text-[var(--status-red)]"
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
            )}

            {/* 2. SKILLS & RULES (AGENTS.md / CLAUDE.md) */}
            {managementTab === "skills" && (
              <div className="space-y-6">
                {/* Inline AGENTS.md / CLAUDE.md editor */}
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4">
                  <div className="mb-2.5 flex items-center justify-between">
                    <div className="flex items-center gap-1.5">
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
                              ? "bg-[var(--bg-canvas)] font-medium text-[var(--text-primary)] border border-[var(--border-default)]"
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
                        onClick={() => runSlashAndClose("/init")}
                        className="rounded-md border border-[var(--border-default)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                      >
                        Generate via /init
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveDoc()}
                        className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-bg)] px-3 py-1 text-[11.5px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                      >
                        {docSaved ? <Check className="h-3 w-3" /> : <Save className="h-3 w-3" />}
                        {docSaved ? "Saved" : "Save"}
                      </button>
                    </div>
                  </div>

                  <textarea
                    rows={8}
                    value={docContent}
                    onChange={(e) => setDocContent(e.target.value)}
                    placeholder={`Write repository instructions for ${selectedDoc}…`}
                    className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-3 font-mono text-[12px] leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  />
                </div>

                {/* Skills inventory + creator */}
                <div>
                  <div className="mb-2.5 flex items-center justify-between">
                    <div>
                      <div className="font-medium text-[var(--text-primary)]">
                        Discovered Skills ({skills.length})
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        Scanned from .omp/skills, ~/.omp/agent/skills, .claude/skills & Antigravity
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setNewSkillOpen((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-bg)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      New Skill
                    </button>
                  </div>

                  {newSkillOpen && (
                    <form
                      onSubmit={handleCreateSkill}
                      className="mb-3 space-y-2.5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] p-3.5"
                    >
                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="text"
                          required
                          value={skillName}
                          onChange={(e) => setSkillName(e.target.value)}
                          placeholder="skill-slug"
                          className="rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)]"
                        />
                        <input
                          type="text"
                          required
                          value={skillDesc}
                          onChange={(e) => setSkillDesc(e.target.value)}
                          placeholder="Short description"
                          className="rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)]"
                        />
                        <select
                          value={skillScope}
                          onChange={(e) => setSkillScope(e.target.value as "project" | "user")}
                          className="rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)]"
                        >
                          <option value="project">Project (.omp/skills)</option>
                          <option value="user">Global (~/.omp/agent/skills)</option>
                        </select>
                      </div>
                      <textarea
                        rows={4}
                        value={skillBody}
                        onChange={(e) => setSkillBody(e.target.value)}
                        className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] p-2.5 font-mono text-[11.5px] text-[var(--text-primary)]"
                      />
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setNewSkillOpen(false)}
                          className="rounded-md border border-[var(--border-default)] px-2.5 py-1 text-[11.5px]"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="rounded-md bg-[var(--accent-bg)] px-3 py-1 text-[11.5px] font-medium text-[var(--accent-fg)]"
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
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[12px] font-medium text-[var(--text-primary)]">
                            {sk.name}
                          </span>
                          <span className="rounded border border-[var(--border-subtle)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--text-muted)]">
                            {sk.scope}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-[11.5px] text-[var(--text-secondary)]">
                          {sk.description}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* 3. GIT WORKTREES */}
            {managementTab === "worktrees" && (
              <div className="space-y-4">
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Run parallel Claude Code / omp agents on isolated git branches simultaneously without conflicting working trees.
                </p>

                <form onSubmit={handleCreateWt} className="flex gap-2">
                  <input
                    type="text"
                    value={newBranch}
                    onChange={(e) => setNewBranch(e.target.value)}
                    placeholder="New branch name (e.g. feat/auth-refactor)"
                    className="flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none"
                  />
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-bg)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                  >
                    <GitBranch className="h-3.5 w-3.5" />
                    Create & Open Tab
                  </button>
                </form>

                {wtMsg && (
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 font-mono text-[11.5px] text-[var(--text-secondary)]">
                    {wtMsg}
                  </div>
                )}

                <div className="space-y-2">
                  {worktrees.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-[var(--border-subtle)] p-6 text-center text-xs text-[var(--text-muted)]">
                      No git worktrees found (open a git repository first).
                    </div>
                  ) : (
                    worktrees.map((wt) => (
                      <div
                        key={wt.path}
                        className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <GitBranch className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                            <span className="font-mono font-medium text-[var(--text-primary)]">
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
                              setManagementOpen(false);
                              void openNewTab(wt.path, {
                                title: wt.branch ? `wt: ${wt.branch}` : "worktree",
                                isWorktree: !wt.isMain,
                              });
                            }}
                            className="rounded-md border border-[var(--border-default)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                          >
                            Open Tab
                          </button>
                          {!wt.isMain && (
                            <button
                              type="button"
                              onClick={async () => {
                                await gitRemoveWorktree(activeWorkspace, wt.path, false);
                                await refreshWorktrees();
                              }}
                              className="rounded-md p-1.5 text-[var(--text-muted)] hover:bg-[var(--status-red-bg)] hover:text-[var(--status-red)]"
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
            )}

            {/* 4. MODELS, ROLES & USAGE */}
            {managementTab === "models" && (
              <div className="space-y-5">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4">
                  <div className="mb-1 font-medium text-[var(--text-primary)]">
                    OMP Multi-Model Role Routing
                  </div>
                  <p className="mb-3 text-[11.5px] text-[var(--text-muted)]">
                    Pin specialized models for lightweight tasks (`--smol`), deep reasoning (`--slow`), architectural planning (`--plan`), or saved presets (`--preset`).
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block font-mono text-[11px] text-[var(--text-muted)]">
                        smol (fast / cheap)
                      </label>
                      <input
                        type="text"
                        value={smolModel}
                        onChange={(e) => setSmolModel(e.target.value)}
                        placeholder="e.g. haiku, gemini-flash"
                        className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-mono text-[11px] text-[var(--text-muted)]">
                        slow (deep reasoning)
                      </label>
                      <input
                        type="text"
                        value={slowModel}
                        onChange={(e) => setSlowModel(e.target.value)}
                        placeholder="e.g. opus, o3"
                        className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-mono text-[11px] text-[var(--text-muted)]">
                        plan (architectural)
                      </label>
                      <input
                        type="text"
                        value={planModel}
                        onChange={(e) => setPlanModel(e.target.value)}
                        placeholder="e.g. opus, sonnet"
                        className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-mono text-[11px] text-[var(--text-muted)]">
                        saved preset
                      </label>
                      <input
                        type="text"
                        value={preset}
                        onChange={(e) => setPreset(e.target.value)}
                        placeholder="optional preset name"
                        className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)]"
                      />
                    </div>
                  </div>
                  <div className="mt-3 flex justify-end">
                    <button
                      type="button"
                      onClick={() => void handleSaveRoles()}
                      className="rounded-md bg-[var(--accent-bg)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                    >
                      Save & Reconnect Tab
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    { label: "Check Provider Usage & Limits", cmd: "/usage show" },
                    { label: "List Saved Model Presets", cmd: "/modelpreset list" },
                    { label: "Toggle Advisor Guardrail", cmd: "/advisor status" },
                    { label: "Toggle Extended Context", cmd: "/extended-context status" },
                    { label: "Toggle Fast Priority Tier", cmd: "/fast" },
                    { label: "Toggle Slow / Flex Tier", cmd: "/slow" },
                  ].map((item) => (
                    <button
                      key={item.cmd}
                      type="button"
                      onClick={() => runSlashAndClose(item.cmd)}
                      className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-left hover:border-[var(--border-default)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      <span className="text-[12px] font-medium text-[var(--text-primary)]">
                        {item.label}
                      </span>
                      <span className="font-mono text-[11px] text-[var(--text-muted)]">
                        {item.cmd}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 5. MEMORY & BACKGROUND JOBS */}
            {managementTab === "memory" && (
              <div className="space-y-4">
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Inspect and control omp's long-term memory bank, mental models, and active background subagents/jobs.
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    { title: "Memory Stats", desc: "Backend status & memory counts", cmd: "/memory stats" },
                    { title: "View Memory Payload", desc: "See what gets injected into context", cmd: "/memory view" },
                    { title: "Consolidate Memory Now", desc: "Run memory consolidation sync", cmd: "/memory sync" },
                    { title: "List Mental Models", desc: "View learned project mental models", cmd: "/memory mm list" },
                    { title: "Background Jobs & Subagents", desc: "Inspect live running proc:// jobs", cmd: "/jobs full" },
                    { title: "Kill All Background Jobs", desc: "Stop all detached shell jobs", cmd: "/jobs kill all" },
                    { title: "Forget File Approvals", desc: "Reset remembered Ask permissions", cmd: "/forget-approvals" },
                    { title: "Show All Active Tools", desc: "List built-in, MCP & extension tools", cmd: "/tools" },
                  ].map((action) => (
                    <button
                      key={action.cmd}
                      type="button"
                      onClick={() => runSlashAndClose(action.cmd)}
                      className="flex flex-col items-start rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-left transition hover:border-[var(--border-default)] hover:bg-[var(--bg-surface-hover)]"
                    >
                      <div className="flex w-full items-center justify-between">
                        <span className="font-medium text-[var(--text-primary)]">{action.title}</span>
                        <span className="font-mono text-[10.5px] text-[var(--text-muted)]">
                          {action.cmd}
                        </span>
                      </div>
                      <span className="mt-1 text-[11.5px] text-[var(--text-muted)]">
                        {action.desc}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 6. WORKFLOWS & EXTERNAL SESSION IMPORT */}
            {managementTab === "workflows" && (
              <div className="space-y-6">
                {/* Import from Claude Code / Codex / Antigravity CLI */}
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-4">
                  <div className="mb-1 flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                    <Download className="h-3.5 w-3.5" />
                    Import External Agent Session
                  </div>
                  <p className="mb-3 text-[11.5px] text-[var(--text-muted)]">
                    Bring an existing conversation directly into Sangi-omj using omp's native session importers.
                  </p>
                  <div className="grid grid-cols-3 gap-2.5">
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
                          setManagementOpen(false);
                          void importExternalSession(src.id);
                        }}
                        className="flex flex-col items-start rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] p-3 text-left hover:bg-[var(--bg-surface-hover)]"
                      >
                        <span className="font-medium text-[var(--text-primary)]">{src.label}</span>
                        <span className="mt-0.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                          {src.flag}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Custom Reusable Workflows */}
                <div className="space-y-3">
                  <div className="font-medium text-[var(--text-primary)]">
                    Reusable Workflows ({workflows.length})
                  </div>

                  <div className="space-y-2">
                    {workflows.map((wf) => (
                      <div
                        key={wf.id}
                        className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <Sparkles className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                            <span className="font-medium text-[var(--text-primary)]">
                              {wf.name}
                            </span>
                            {wf.builtin && (
                              <span className="rounded border border-[var(--border-subtle)] px-1.5 py-0.2 font-mono text-[10px] text-[var(--text-muted)]">
                                builtin
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 truncate text-[11.5px] text-[var(--text-muted)]">
                            {wf.description}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => runSlashAndClose(wf.prompt)}
                            className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-fg)]"
                          >
                            <Play className="h-3 w-3" />
                            Run
                          </button>
                          {!wf.builtin && (
                            <button
                              type="button"
                              onClick={() => deleteWorkflow(wf.id)}
                              className="rounded-md p-1.5 text-[var(--text-muted)] hover:text-[var(--status-red)]"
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
                        className="rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)]"
                      />
                      <input
                        type="text"
                        value={wfDesc}
                        onChange={(e) => setWfDesc(e.target.value)}
                        placeholder="Short description"
                        className="rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-[12px] text-[var(--text-primary)]"
                      />
                    </div>
                    <textarea
                      rows={3}
                      value={wfPrompt}
                      onChange={(e) => setWfPrompt(e.target.value)}
                      placeholder="Prompt instructions to run when triggered…"
                      className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] p-2.5 font-mono text-[11.5px] text-[var(--text-primary)]"
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1 rounded-md bg-[var(--accent-bg)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--accent-fg)]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Workflow
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
