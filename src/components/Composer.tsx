import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Brain,
  ChevronDown,
  CornerDownLeft,
  FileCode,
  Layers,
  Minimize2,
  Search,
  Square,
  Zap,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import { searchWorkspaceFiles } from "../lib/tauri";
import { formatTokens } from "../lib/format";
import type { ModelInfo, SlashCommand, WorkspaceFileEntry } from "../types/omp";

const FALLBACK_COMMANDS: SlashCommand[] = [
  { name: "model", description: "Show or switch current model", source: "builtin" },
  { name: "effort", description: "Set reasoning effort level", source: "builtin" },
  { name: "compact", description: "Compact conversation context", source: "builtin" },
  { name: "context", description: "Show context token usage", source: "builtin" },
  { name: "tools", description: "Show enabled omp tools", source: "builtin" },
  { name: "usage", description: "Show token usage & limits", source: "builtin" },
  { name: "commit", description: "Commit agent changes", source: "builtin" },
  { name: "review", description: "Launch interactive code review", source: "custom" },
  { name: "mcp", description: "Manage MCP servers", source: "builtin" },
  { name: "todo", description: "Manage session todo list", source: "builtin" },
  { name: "fast", description: "Toggle fast priority tier", source: "builtin" },
  { name: "slow", description: "Toggle slow/flex mode", source: "builtin" },
];

export function Composer() {
  const {
    composerDraft,
    setComposerDraft,
    sendPrompt,
    abortTurn,
    ompState,
    availableModels,
    availableCommands,
    selectModel,
    selectThinkingLevel,
    activeWorkspace,
    connectionStatus,
  } = useApp();

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const [effortPopoverOpen, setEffortPopoverOpen] = useState(false);

  // @file mention autocomplete state
  const [atQuery, setAtQuery] = useState<string | null>(null);
  const [atFiles, setAtFiles] = useState<WorkspaceFileEntry[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const isStreaming = Boolean(ompState.isStreaming);
  const commandsList = availableCommands.length > 0 ? availableCommands : FALLBACK_COMMANDS;

  // Detect active `/` slash query at start of input
  const slashQuery = useMemo(() => {
    if (!composerDraft.startsWith("/")) return null;
    if (composerDraft.includes("\n")) return null;
    const spaceIdx = composerDraft.indexOf(" ");
    if (spaceIdx > 0) return null;
    return composerDraft.slice(1).toLowerCase();
  }, [composerDraft]);

  const matchingCommands = useMemo(() => {
    if (slashQuery === null) return [];
    return commandsList
      .filter(
        (c) =>
          c.name.toLowerCase().includes(slashQuery) ||
          c.description.toLowerCase().includes(slashQuery)
      )
      .slice(0, 10);
  }, [commandsList, slashQuery]);

  // Detect `@query` near the end of draft
  useEffect(() => {
    const m = composerDraft.match(/(?:^|\s)@([A-Za-z0-9_./\\-]*)$/);
    if (m) {
      setAtQuery(m[1]);
      setSelectedIndex(0);
    } else {
      setAtQuery(null);
      setAtFiles([]);
    }
  }, [composerDraft]);

  useEffect(() => {
    if (atQuery === null || !activeWorkspace) return;
    let active = true;
    searchWorkspaceFiles(activeWorkspace, atQuery, 12)
      .then((res) => {
        if (active) setAtFiles(res);
      })
      .catch(() => {
        if (active) setAtFiles([]);
      });
    return () => {
      active = false;
    };
  }, [atQuery, activeWorkspace]);

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [composerDraft]);

  const applySlashCommand = (cmd: SlashCommand) => {
    setComposerDraft(`/${cmd.name} `);
    setSelectedIndex(0);
    textareaRef.current?.focus();
  };

  const applyFileMention = (file: WorkspaceFileEntry) => {
    setComposerDraft((prev) =>
      prev.replace(/(^|\s)@[A-Za-z0-9_./\\-]*$/, `$1@${file.relativePath} `)
    );
    setAtQuery(null);
    setSelectedIndex(0);
    textareaRef.current?.focus();
  };

  const handleSubmit = async (mode: "prompt" | "steer" | "follow_up" = "prompt") => {
    const text = composerDraft.trim();
    if (!text) return;
    setComposerDraft("");
    setAtQuery(null);
    await sendPrompt(text, mode);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const slashVisible = slashQuery !== null && matchingCommands.length > 0;
    const atVisible = atQuery !== null && atFiles.length > 0;

    if (slashVisible) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((i) => (i + 1) % matchingCommands.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) => (i - 1 + matchingCommands.length) % matchingCommands.length);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        applySlashCommand(matchingCommands[selectedIndex] ?? matchingCommands[0]);
        return;
      }
    }

    if (atVisible) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((i) => (i + 1) % atFiles.length);
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) => (i - 1 + atFiles.length) % atFiles.length);
        return;
      }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
        e.preventDefault();
        applyFileMention(atFiles[selectedIndex] ?? atFiles[0]);
        return;
      }
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (isStreaming) {
        void handleSubmit(e.altKey ? "follow_up" : "steer");
      } else {
        void handleSubmit("prompt");
      }
    }
  };

  const filteredModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    const list = q
      ? availableModels.filter(
          (m) =>
            m.id.toLowerCase().includes(q) ||
            (m.name && m.name.toLowerCase().includes(q)) ||
            m.provider.toLowerCase().includes(q)
        )
      : availableModels;
    const grouped = new Map<string, ModelInfo[]>();
    for (const m of list.slice(0, 60)) {
      const group = grouped.get(m.provider) ?? [];
      group.push(m);
      grouped.set(m.provider, group);
    }
    return Array.from(grouped.entries());
  }, [availableModels, modelSearch]);

  const thinkingLevels = ompState.thinkingLevels ?? [
    "off",
    "auto",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ];

  return (
    <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-5 pt-3 pb-4">
      <div className="relative mx-auto max-w-[820px]">
        {/* Floating Slash Command Menu */}
        {slashQuery !== null && matchingCommands.length > 0 && (
          <div className="absolute right-0 bottom-full left-0 z-30 mb-2 overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-1.5 font-mono text-[10.5px] text-[var(--text-muted)]">
              <span>omp commands</span>
              <span>↑↓ navigate · Tab/Enter insert</span>
            </div>
            <div className="max-h-60 overflow-y-auto p-1">
              {matchingCommands.map((cmd, idx) => (
                <button
                  key={cmd.name}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySlashCommand(cmd);
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left transition ${
                    idx === selectedIndex
                      ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="font-mono text-[12px] font-medium text-[var(--text-primary)]">
                      /{cmd.name}
                    </span>
                    {cmd.input?.hint && (
                      <span className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                        {cmd.input.hint}
                      </span>
                    )}
                  </div>
                  <span className="max-w-[50%] truncate text-[11.5px] text-[var(--text-muted)]">
                    {cmd.description}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Floating @file Mention Menu */}
        {atQuery !== null && atFiles.length > 0 && (
          <div className="absolute right-0 bottom-full left-0 z-30 mb-2 overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-1.5 font-mono text-[10.5px] text-[var(--text-muted)]">
              <span>workspace files</span>
              <span>↑↓ navigate · Tab/Enter mention</span>
            </div>
            <div className="max-h-56 overflow-y-auto p-1">
              {atFiles.map((file, idx) => (
                <button
                  key={file.relativePath}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyFileMention(file);
                  }}
                  className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-mono text-[12px] transition ${
                    idx === selectedIndex
                      ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60"
                  }`}
                >
                  <FileCode className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                  <span className="truncate">{file.relativePath}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Model Switcher Popover */}
        {modelPopoverOpen && (
          <div className="absolute bottom-full left-0 z-30 mb-2 w-[360px] overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-2xl">
            <div className="border-b border-[var(--border-subtle)] p-2">
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="text"
                  autoFocus
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder="Search omp models…"
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-1.5 pr-2.5 pl-8 text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
              </div>
            </div>
            <div className="max-h-72 overflow-y-auto p-1.5">
              {filteredModels.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                  No models returned by omp yet.
                </div>
              ) : (
                filteredModels.map(([provider, models]) => (
                  <div key={provider} className="mb-2">
                    <div className="px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                      {provider}
                    </div>
                    {models.map((m) => {
                      const active =
                        ompState.model?.id === m.id && ompState.model?.provider === m.provider;
                      return (
                        <button
                          key={`${m.provider}/${m.id}`}
                          type="button"
                          onClick={() => {
                            void selectModel(m.provider, m.id);
                            setModelPopoverOpen(false);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[12px] transition ${
                            active
                              ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60 hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <span className="truncate">{m.name || m.id}</span>
                          {m.contextWindow && (
                            <span className="shrink-0 font-mono text-[10.5px] text-[var(--text-muted)]">
                              {formatTokens(m.contextWindow)}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Effort Popover */}
        {effortPopoverOpen && (
          <div className="absolute bottom-full left-40 z-30 mb-2 w-44 overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] p-1 shadow-2xl">
            <div className="px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              Reasoning effort
            </div>
            {thinkingLevels.map((lvl) => {
              const active = ompState.thinkingLevel === lvl;
              return (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => {
                    void selectThinkingLevel(lvl);
                    setEffortPopoverOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left font-mono text-[12px] transition ${
                    active
                      ? "bg-[var(--bg-surface-hover)] font-medium text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]/60"
                  }`}
                >
                  <span>{lvl}</span>
                  {active && <span className="h-1.5 w-1.5 rounded-full bg-[var(--text-primary)]" />}
                </button>
              );
            })}
          </div>
        )}

        {/* Main Claude Code-style Composer Box in Vercel Design Language */}
        <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-input)] transition-colors focus-within:border-[var(--border-strong)]">
          <textarea
            ref={textareaRef}
            rows={1}
            value={composerDraft}
            onChange={(e) => setComposerDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              connectionStatus === "ready"
                ? isStreaming
                  ? "Type to steer active turn (Enter) or Esc to stop…"
                  : "Ask Sangi-omj anything… (/ for commands, @ for files, ! for bash)"
                : "Connect omp to start coding…"
            }
            className="w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[13.5px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />

          {/* Bottom control strip */}
          <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)]/70 px-2.5 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Model Switcher Pill */}
              <button
                type="button"
                onClick={() => {
                  setEffortPopoverOpen(false);
                  setModelPopoverOpen((v) => !v);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 text-[11.5px] font-medium text-[var(--text-primary)] transition hover:border-[var(--border-default)]"
              >
                <Layers className="h-3 w-3 text-[var(--text-muted)]" />
                <span className="max-w-[160px] truncate">
                  {ompState.model?.name || ompState.model?.id || "Select model"}
                </span>
                <ChevronDown className="h-3 w-3 text-[var(--text-muted)]" />
              </button>

              {/* Thinking Effort Pill */}
              <button
                type="button"
                onClick={() => {
                  setModelPopoverOpen(false);
                  setEffortPopoverOpen((v) => !v);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 font-mono text-[11px] text-[var(--text-secondary)] transition hover:border-[var(--border-default)] hover:text-[var(--text-primary)]"
              >
                <Brain className="h-3 w-3 text-[var(--text-muted)]" />
                <span>{ompState.thinkingLevel || "auto"}</span>
              </button>

              {/* Quick omp mode pills */}
              <button
                type="button"
                onClick={() => void sendPrompt("/fast")}
                title="Toggle fast priority tier (/fast)"
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition ${
                  ompState.fastModeEnabled
                    ? "border-[var(--status-amber)]/50 bg-[var(--status-amber-bg)] text-[var(--status-amber)]"
                    : "border-transparent text-[var(--text-muted)] hover:border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Zap className="h-3 w-3" />
                <span>Fast</span>
              </button>

              <button
                type="button"
                onClick={() => void sendPrompt("/compact")}
                title="Compact conversation (/compact)"
                className="inline-flex items-center gap-1 rounded-md border border-transparent px-2 py-1 text-[11px] text-[var(--text-muted)] transition hover:border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
              >
                <Minimize2 className="h-3 w-3" />
                <span>Compact</span>
              </button>
            </div>

            {/* Right submit / steer / abort actions */}
            <div className="flex items-center gap-1.5">
              {isStreaming && (
                <button
                  type="button"
                  onClick={() => void abortTurn()}
                  title="Stop generation (Esc)"
                  className="inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--status-red)]/40 bg-[var(--status-red-bg)] px-2.5 text-[11.5px] font-medium text-[var(--status-red)] transition hover:bg-[var(--status-red)]/20"
                >
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop</span>
                </button>
              )}

              <button
                type="button"
                disabled={!composerDraft.trim() || connectionStatus !== "ready"}
                onClick={() => void handleSubmit(isStreaming ? "steer" : "prompt")}
                title={isStreaming ? "Steer running agent" : "Send message (Enter)"}
                className="inline-flex h-7 items-center justify-center gap-1 rounded-md bg-[var(--accent-bg)] px-2.5 text-[12px] font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-35"
              >
                {isStreaming ? (
                  <>
                    <CornerDownLeft className="h-3.5 w-3.5" />
                    <span>Steer</span>
                  </>
                ) : (
                  <ArrowUp className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
