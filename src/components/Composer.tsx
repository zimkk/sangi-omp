import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Brain,
  ChevronDown,
  CornerDownLeft,
  FileCode,
  ImagePlus,
  Layers,
  ListPlus,
  Minimize2,
  Search,
  Shield,
  Sparkles,
  Square,
  X,
  Zap,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import { searchWorkspaceFiles } from "../lib/tauri";
import { formatTokens } from "../lib/format";
import type {
  ImageAttachment,
  ModelInfo,
  PermissionMode,
  SlashCommand,
  WorkspaceFileEntry,
} from "../types/omp";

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

const MODE_META: Record<
  PermissionMode,
  { label: string; desc: string; color: string; bg: string }
> = {
  ask: {
    label: "Ask",
    desc: "Prompt before edits & commands",
    color: "var(--text-secondary)",
    bg: "var(--bg-subtle)",
  },
  plan: {
    label: "Plan",
    desc: "Read-only planning before editing",
    color: "var(--status-blue)",
    bg: "var(--status-blue-bg)",
  },
  auto_edits: {
    label: "Auto-edits",
    desc: "Auto-approve file edits; ask for risky shell",
    color: "var(--status-green)",
    bg: "var(--status-green-bg)",
  },
  yolo: {
    label: "YOLO",
    desc: "Auto-approve all tool confirmations",
    color: "var(--status-amber)",
    bg: "var(--status-amber-bg)",
  },
};

function readFileAsImage(file: File): Promise<ImageAttachment | null> {
  return new Promise((resolve) => {
    if (!file.type.startsWith("image/")) {
      resolve(null);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? "");
      const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
      resolve({
        id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: file.name || "pasted-image.png",
        mimeType: file.type || "image/png",
        dataUrl,
        base64,
      });
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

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
    permissionMode,
    setPermissionMode,
    queuedPrompts,
    removeQueuedPrompt,
    workflows,
  } = useApp();

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const [effortPopoverOpen, setEffortPopoverOpen] = useState(false);
  const [modePopoverOpen, setModePopoverOpen] = useState(false);
  const [workflowPopoverOpen, setWorkflowPopoverOpen] = useState(false);

  const [images, setImages] = useState<ImageAttachment[]>([]);
  const [dragOver, setDragOver] = useState(false);

  // @file mention autocomplete state
  const [atQuery, setAtQuery] = useState<string | null>(null);
  const [atFiles, setAtFiles] = useState<WorkspaceFileEntry[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const isStreaming = Boolean(ompState.isStreaming);
  const commandsList = availableCommands.length > 0 ? availableCommands : FALLBACK_COMMANDS;

  const closeAllPopovers = () => {
    setModelPopoverOpen(false);
    setEffortPopoverOpen(false);
    setModePopoverOpen(false);
    setWorkflowPopoverOpen(false);
  };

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

  const attachFiles = async (fileList: FileList | File[]) => {
    const arr = Array.from(fileList);
    const loaded: ImageAttachment[] = [];
    for (const f of arr) {
      const img = await readFileAsImage(f);
      if (img) loaded.push(img);
    }
    if (loaded.length > 0) {
      setImages((prev) => [...prev, ...loaded]);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const f = item.getAsFile();
        if (f) imageFiles.push(f);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      void attachFiles(imageFiles);
    }
  };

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
    if (!text && images.length === 0) return;
    const attached = [...images];
    setComposerDraft("");
    setImages([]);
    setAtQuery(null);
    closeAllPopovers();
    await sendPrompt(text, mode, attached);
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

  const modeStyle = MODE_META[permissionMode];

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        if (e.dataTransfer?.files?.length) {
          void attachFiles(e.dataTransfer.files);
        }
      }}
      className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-5 pt-3 pb-4"
    >
      <div className="relative mx-auto max-w-[820px]">
        {/* Queued Follow-ups Strip (Antigravity / Claude Code prompt queue) */}
        {queuedPrompts.length > 0 && (
          <div className="mb-2 space-y-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2">
            <div className="flex items-center justify-between px-1 font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              <span>Queued follow-ups ({queuedPrompts.length}) — runs automatically after current turn</span>
            </div>
            {queuedPrompts.map((q) => (
              <div
                key={q.id}
                className="flex items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[11.5px]"
              >
                <span className="min-w-0 flex-1 truncate text-[var(--text-primary)]">{q.text}</span>
                <button
                  type="button"
                  onClick={() => removeQueuedPrompt(q.id)}
                  className="text-[var(--text-muted)] hover:text-[var(--status-red)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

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

        {/* Permission Mode Popover */}
        {modePopoverOpen && (
          <div className="absolute bottom-full left-0 z-30 mb-2 w-72 overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] p-1.5 shadow-2xl">
            <div className="flex items-center justify-between px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              <span>Permission Mode</span>
              <span>⇧Tab</span>
            </div>
            {(["ask", "plan", "auto_edits", "yolo"] as PermissionMode[]).map((m) => {
              const meta = MODE_META[m];
              const active = permissionMode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setPermissionMode(m);
                    setModePopoverOpen(false);
                  }}
                  className={`flex w-full flex-col rounded-lg px-2.5 py-2 text-left transition ${
                    active ? "bg-[var(--bg-surface-hover)]" : "hover:bg-[var(--bg-surface-hover)]/60"
                  }`}
                >
                  <span className="text-[12px] font-medium" style={{ color: meta.color }}>
                    {meta.label}
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)]">{meta.desc}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Model Switcher Popover */}
        {modelPopoverOpen && (
          <div className="absolute bottom-full left-16 z-30 mb-2 w-[360px] overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-2xl">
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
          <div className="absolute bottom-full left-56 z-30 mb-2 w-44 overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] p-1 shadow-2xl">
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

        {/* Workflows Quick Menu */}
        {workflowPopoverOpen && (
          <div className="absolute bottom-full left-72 z-30 mb-2 w-80 overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] p-1.5 shadow-2xl">
            <div className="px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              Reusable Workflows
            </div>
            <div className="max-h-60 space-y-0.5 overflow-y-auto">
              {workflows.map((wf) => (
                <button
                  key={wf.id}
                  type="button"
                  onClick={() => {
                    setWorkflowPopoverOpen(false);
                    void sendPrompt(wf.prompt);
                  }}
                  className="flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-surface-hover)]"
                >
                  <span className="text-[12px] font-medium text-[var(--text-primary)]">
                    {wf.name}
                  </span>
                  <span className="truncate text-[11px] text-[var(--text-muted)]">
                    {wf.description}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Main Claude Code-style Composer Box */}
        <div
          className={`rounded-xl border bg-[var(--bg-input)] transition-colors ${
            dragOver
              ? "border-[var(--status-blue)] ring-1 ring-[var(--status-blue)]"
              : "border-[var(--border-default)] focus-within:border-[var(--border-strong)]"
          }`}
        >
          {/* Image attachment previews */}
          {images.length > 0 && (
            <div className="flex flex-wrap gap-2 border-b border-[var(--border-subtle)]/70 px-3 pt-2.5 pb-2">
              {images.map((img) => (
                <div
                  key={img.id}
                  className="group relative flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-1 pr-2"
                >
                  <img
                    src={img.dataUrl}
                    alt={img.name}
                    className="h-9 w-9 rounded object-cover"
                  />
                  <span className="max-w-[120px] truncate font-mono text-[10.5px] text-[var(--text-secondary)]">
                    {img.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setImages((prev) => prev.filter((x) => x.id !== img.id))}
                    className="rounded-full p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={1}
            value={composerDraft}
            onChange={(e) => setComposerDraft(e.target.value)}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              connectionStatus === "ready"
                ? isStreaming
                  ? "Type to steer (Enter), queue follow-up (⌥Enter), or Esc to stop…"
                  : "Ask Sangi-omj anything… (/ commands, @ files, ! bash, ⌘V paste image)"
                : "Connect omp to start coding…"
            }
            className="w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[13.5px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void attachFiles(e.target.files);
              e.target.value = "";
            }}
          />

          {/* Bottom Control Strip */}
          <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)]/70 px-2.5 py-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* Claude Code Permission Mode Pill */}
              <button
                type="button"
                onClick={() => {
                  const next = !modePopoverOpen;
                  closeAllPopovers();
                  setModePopoverOpen(next);
                }}
                title="Permission mode (Shift+Tab to cycle)"
                style={{ color: modeStyle.color, backgroundColor: modeStyle.bg }}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 font-mono text-[11px] font-medium transition hover:border-[var(--border-default)]"
              >
                <Shield className="h-3 w-3" />
                <span>{modeStyle.label}</span>
              </button>

              {/* Model Switcher Pill */}
              <button
                type="button"
                onClick={() => {
                  const next = !modelPopoverOpen;
                  closeAllPopovers();
                  setModelPopoverOpen(next);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 text-[11.5px] font-medium text-[var(--text-primary)] transition hover:border-[var(--border-default)]"
              >
                <Layers className="h-3 w-3 text-[var(--text-muted)]" />
                <span className="max-w-[140px] truncate">
                  {ompState.model?.name || ompState.model?.id || "Model"}
                </span>
                <ChevronDown className="h-3 w-3 text-[var(--text-muted)]" />
              </button>

              {/* Thinking Effort Pill */}
              <button
                type="button"
                onClick={() => {
                  const next = !effortPopoverOpen;
                  closeAllPopovers();
                  setEffortPopoverOpen(next);
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 font-mono text-[11px] text-[var(--text-secondary)] transition hover:border-[var(--border-default)] hover:text-[var(--text-primary)]"
              >
                <Brain className="h-3 w-3 text-[var(--text-muted)]" />
                <span>{ompState.thinkingLevel || "auto"}</span>
              </button>

              {/* Workflows Menu */}
              <button
                type="button"
                onClick={() => {
                  const next = !workflowPopoverOpen;
                  closeAllPopovers();
                  setWorkflowPopoverOpen(next);
                }}
                title="Run a reusable workflow"
                className="inline-flex items-center gap-1 rounded-md border border-transparent px-2 py-1 text-[11px] text-[var(--text-muted)] transition hover:border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
              >
                <Sparkles className="h-3 w-3" />
                <span className="hidden sm:inline">Workflows</span>
              </button>

              {/* Attach image */}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Attach image (or paste / drag-and-drop)"
                className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <ImagePlus className="h-3.5 w-3.5" />
              </button>

              {/* Fast & Compact quick pills */}
              <button
                type="button"
                onClick={() => void sendPrompt("/fast")}
                title="Toggle fast priority tier (/fast)"
                className={`hidden items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition md:inline-flex ${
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
                className="hidden items-center gap-1 rounded-md border border-transparent px-2 py-1 text-[11px] text-[var(--text-muted)] transition hover:border-[var(--border-subtle)] hover:text-[var(--text-primary)] lg:inline-flex"
              >
                <Minimize2 className="h-3 w-3" />
                <span>Compact</span>
              </button>
            </div>

            {/* Right submit / queue / steer / abort */}
            <div className="flex items-center gap-1.5">
              {isStreaming && composerDraft.trim() && (
                <button
                  type="button"
                  onClick={() => void handleSubmit("follow_up")}
                  title="Queue as follow-up after current turn (⌥Enter)"
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                >
                  <ListPlus className="h-3 w-3" />
                  <span>Queue</span>
                </button>
              )}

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
                disabled={(!composerDraft.trim() && images.length === 0) || connectionStatus !== "ready"}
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
