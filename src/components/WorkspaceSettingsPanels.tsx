import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Download,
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
  listInstructionDocs,
  listMcpServers,
  listSkills,
  saveMcpServer,
  writeWorkspaceFile,
} from "../lib/tauri";
import { parseExtraEnv } from "../lib/format";
import { CODE_INPUT } from "../lib/input";
import type { InstructionDoc, McpServerEntry, SkillInfo } from "../types/omp";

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
      setMsg("Saved to mcp.json & reloading MCP servers…");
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
        <p className="text-body text-[var(--text-secondary)]">
          Manage Model Context Protocol servers across project, user, and Claude configs.
        </p>
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => runSlash("/mcp list")}
            className="rounded-lg border border-[var(--border-default)] px-2.5 py-1 font-mono text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
          >
            /mcp list
          </button>
          <button
            type="button"
            onClick={() => runSlash("/mcp reload")}
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-default)] px-2.5 py-1 text-caption text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
          >
            <RefreshCw className="h-3 w-3" />
            Reload
          </button>
        </div>
      </div>

      <form
        onSubmit={handleSave}
        className="space-y-2.5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
      >
        <div className="text-body font-medium text-[var(--text-primary)]">Add MCP Server</div>
        <div className="grid grid-cols-3 gap-2">
          <input
            type="text"
            required
            {...CODE_INPUT}
            value={mcpName}
            onChange={(e) => setMcpName(e.target.value)}
            placeholder="Name (e.g. github)"
            className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-body text-[var(--text-primary)] outline-none"
          />
          <select
            value={mcpScope}
            onChange={(e) => setMcpScope(e.target.value as "project" | "user")}
            className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body text-[var(--text-primary)] outline-none"
          >
            <option value="project">Project (.omp/mcp.json)</option>
            <option value="user">User (~/.omp/agent/mcp.json)</option>
          </select>
          <select
            value={mcpTransport}
            onChange={(e) => setMcpTransport(e.target.value as "stdio" | "http")}
            className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body text-[var(--text-primary)] outline-none"
          >
            <option value="stdio">stdio command</option>
            <option value="http">HTTP / SSE URL</option>
          </select>
        </div>

        {mcpTransport === "stdio" ? (
          <div className="grid grid-cols-3 gap-2">
            <input
              type="text"
              {...CODE_INPUT}
              value={mcpCommand}
              onChange={(e) => setMcpCommand(e.target.value)}
              placeholder="npx / bunx / uvx"
              className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-body text-[var(--text-primary)] outline-none"
            />
            <input
              type="text"
              {...CODE_INPUT}
              value={mcpArgs}
              onChange={(e) => setMcpArgs(e.target.value)}
              placeholder="Arguments separated by spaces"
              className="col-span-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-body text-[var(--text-primary)] outline-none"
            />
          </div>
        ) : (
          <input
            type="url"
            {...CODE_INPUT}
            value={mcpUrl}
            onChange={(e) => setMcpUrl(e.target.value)}
            placeholder="https://mcp.example.com/sse"
            className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-body text-[var(--text-primary)] outline-none"
          />
        )}

        <input
          type="text"
          {...CODE_INPUT}
          value={mcpEnv}
          onChange={(e) => setMcpEnv(e.target.value)}
          placeholder="Optional ENV (KEY=VALUE)"
          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-caption text-[var(--text-primary)] outline-none"
        />

        <div className="flex items-center justify-between">
          <span className="font-mono text-caption text-[var(--text-muted)]">{msg || ""}</span>
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-bg)] px-3 py-1.5 text-caption font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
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
              className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-body font-medium text-[var(--text-primary)]">
                    {srv.name}
                  </span>
                  <span className="rounded border border-[var(--border-subtle)] px-1.5 py-0.2 font-mono text-micro text-[var(--text-muted)]">
                    {srv.scope}
                  </span>
                </div>
                <div className="mt-0.5 truncate font-mono text-caption text-[var(--text-muted)]">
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
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-default)] px-2.5 py-1 text-caption text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                  >
                    <Download className="h-3 w-3" />
                    Import
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => runSlash(`/mcp test ${srv.name}`)}
                      className="rounded-lg border border-[var(--border-subtle)] px-2 py-1 font-mono text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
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
  const selectedDocRef = useRef(selectedDoc);
  selectedDocRef.current = selectedDoc;
  const [docContent, setDocContent] = useState("");
  const [docSaved, setDocSaved] = useState(false);
  const [creating, setCreating] = useState(false);
  const [skillName, setSkillName] = useState("");
  const [skillDesc, setSkillDesc] = useState("");
  const [skillScope, setSkillScope] = useState<"project" | "user">("project");
  const [skillBody, setSkillBody] = useState(
    "# Instructions\n\nDescribe when and how Sangi should use this skill."
  );

  const refresh = useCallback(async () => {
    if (!activeWorkspace) return;
    const [sk, ins] = await Promise.all([
      listSkills(activeWorkspace),
      listInstructionDocs(activeWorkspace),
    ]);
    setSkills(sk);
    setDocs(ins);
    const chosen = ins.find((d) => d.relativePath === selectedDocRef.current) ?? ins[0];
    if (chosen) {
      setSelectedDoc(chosen.relativePath);
      setDocContent(chosen.content);
    }
  }, [activeWorkspace]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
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
                className={`rounded-md px-2.5 py-1 font-mono text-caption transition ${
                  selectedDoc === d.relativePath
                    ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {d.name}
                {!d.exists && <span className="ml-1">(new)</span>}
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
              className="rounded-lg border border-[var(--border-default)] px-2.5 py-1 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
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
              className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-bg)] px-3 py-1 text-caption font-medium text-[var(--accent-fg)]"
            >
              {docSaved ? <Check className="h-3 w-3" /> : <Save className="h-3 w-3" />}
              {docSaved ? "Saved" : "Save"}
            </button>
          </div>
        </div>

        <textarea
          rows={7}
          {...CODE_INPUT}
          value={docContent}
          onChange={(e) => setDocContent(e.target.value)}
          placeholder={`Write repository instructions for ${selectedDoc}…`}
          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-3 font-mono text-body leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
        />
      </div>

      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-body font-medium text-[var(--text-primary)]">
            Installed Skills ({skills.length})
          </span>
          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-bg)] px-2.5 py-1 text-caption font-medium text-[var(--accent-fg)]"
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
                {...CODE_INPUT}
                value={skillName}
                onChange={(e) => setSkillName(e.target.value)}
                placeholder="skill-slug"
                className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-body text-[var(--text-primary)]"
              />
              <input
                type="text"
                required
                value={skillDesc}
                onChange={(e) => setSkillDesc(e.target.value)}
                placeholder="Description"
                className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body text-[var(--text-primary)]"
              />
              <select
                value={skillScope}
                onChange={(e) => setSkillScope(e.target.value as "project" | "user")}
                className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body text-[var(--text-primary)]"
              >
                <option value="project">Project (.omp/skills)</option>
                <option value="user">Global (~/.omp/agent/skills)</option>
              </select>
            </div>
            <textarea
              rows={4}
              value={skillBody}
              onChange={(e) => setSkillBody(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-2.5 font-mono text-caption text-[var(--text-primary)]"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="rounded-lg border border-[var(--border-default)] px-2.5 py-1 text-caption"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[var(--accent-bg)] px-3 py-1 text-caption font-medium text-[var(--accent-fg)]"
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
              className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-body font-medium text-[var(--text-primary)]">
                  {sk.name}
                </span>
                <span className="rounded border border-[var(--border-subtle)] px-1.5 py-0.2 font-mono text-micro text-[var(--text-muted)]">
                  {sk.scope}
                </span>
              </div>
              <p className="mt-1 line-clamp-2 text-caption text-[var(--text-muted)]">
                {sk.description}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function WorkflowsSettingsPanel() {
  const { workflows, addWorkflow, deleteWorkflow, sendPrompt, setSettingsOpen } = useApp();
  const [wfName, setWfName] = useState("");
  const [wfDesc, setWfDesc] = useState("");
  const [wfPrompt, setWfPrompt] = useState("");

  const runPrompt = (prompt: string) => {
    setSettingsOpen(false);
    void sendPrompt(prompt);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        {workflows.map((wf) => (
          <div
            key={wf.id}
            className="flex items-center justify-between gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <span className="text-body font-medium text-[var(--text-primary)]">
                  {wf.name}
                </span>
              </div>
              <div className="mt-0.5 truncate text-caption text-[var(--text-muted)]">
                {wf.description}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => runPrompt(wf.prompt)}
                className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-bg)] px-2.5 py-1 text-caption font-medium text-[var(--accent-fg)]"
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
        className="space-y-2 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5"
      >
        <div className="text-body font-medium text-[var(--text-primary)]">
          New Custom Workflow
        </div>
        <div className="grid grid-cols-2 gap-2">
          <input
            type="text"
            required
            value={wfName}
            onChange={(e) => setWfName(e.target.value)}
            placeholder="Workflow name"
            className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body text-[var(--text-primary)] outline-none"
          />
          <input
            type="text"
            value={wfDesc}
            onChange={(e) => setWfDesc(e.target.value)}
            placeholder="Short description"
            className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body text-[var(--text-primary)] outline-none"
          />
        </div>
        <textarea
          rows={3}
          required
          value={wfPrompt}
          onChange={(e) => setWfPrompt(e.target.value)}
          placeholder="Prompt instructions to run when triggered…"
          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] p-2.5 font-mono text-caption text-[var(--text-primary)] outline-none"
        />
        <div className="flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent-bg)] px-3 py-1.5 text-caption font-medium text-[var(--accent-fg)]"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Workflow
          </button>
        </div>
      </form>
    </div>
  );
}

export function ToolsExtensionsPanel() {
  const [tab, setTab] = useState<"mcp" | "skills" | "workflows">("mcp");

  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1">
        {(
          [
            { id: "mcp", label: "MCP Servers" },
            { id: "skills", label: "Skills & Rules" },
            { id: "workflows", label: "Workflows" },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`rounded-lg px-3.5 py-1.5 text-body transition ${
              tab === item.id
                ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "mcp" && <McpSettingsPanel />}
      {tab === "skills" && <SkillsSettingsPanel />}
      {tab === "workflows" && <WorkflowsSettingsPanel />}
    </div>
  );
}
