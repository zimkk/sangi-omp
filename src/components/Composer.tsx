import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronDown,
  CornerDownLeft,
  FileCode,
  ListPlus,
  Paperclip,
  Search,
  Sparkles,
  Square,
  X,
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

const MODE_META: Record<PermissionMode, { label: string; desc: string; dot: string }> = {
  ask: { label: "Ask", desc: "Confirm before edits & shell", dot: "var(--text-muted)" },
  plan: { label: "Plan", desc: "Read-only planning before editing", dot: "var(--status-blue)" },
  auto_edits: { label: "Auto-edits", desc: "Auto-accept file edits", dot: "var(--status-green)" },
  yolo: { label: "Bypass", desc: "Auto-accept all tool prompts", dot: "var(--status-amber)" },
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
    settings,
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

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [composerDraft]);

  const attachFiles = async (fileList: FileList | File[]) => {
    const loaded: ImageAttachment[] = [];
    for (const f of Array.from(fileList)) {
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

    const wantsSend = settings.sendWithCmdEnter
      ? e.key === "Enter" && (e.metaKey || e.ctrlKey)
      : e.key === "Enter" && !e.shiftKey;

    if (wantsSend) {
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

  const modeMeta = MODE_META[permissionMode];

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
      className="shrink-0 bg-[var(--bg-canvas)] px-6 pt-1 pb-5"
    >
      <div className="relative mx-auto max-w-[760px]">
        {/* Queued Follow-ups */}
        {queuedPrompts.length > 0 && (
          <div className="mb-2 space-y-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2">
            {queuedPrompts.map((q) => (
              <div
                key={q.id}
                className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-[12px]"
              >
                <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
                  <span className="mr-2 font-mono text-[10.5px] text-[var(--text-muted)]">
                    queued
                  </span>
                  {q.text}
                </span>
                <button
                  type="button"
                  onClick={() => removeQueuedPrompt(q.id)}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Slash Command Menu */}
        {slashQuery !== null && matchingCommands.length > 0 && (
          <div
            style={{ boxShadow: "var(--shadow-popover)" }}
            className="absolute right-0 bottom-full left-0 z-30 mb-2 overflow-hidden rounded-xl bg-[var(--bg-elevated)] p-1"
          >
            <div className="max-h-60 overflow-y-auto">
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
                      ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                  }`}
                >
                  <span className="font-mono text-[12px] font-medium text-[var(--text-primary)]">
                    /{cmd.name}
                  </span>
                  <span className="max-w-[58%] truncate text-[11.5px] text-[var(--text-muted)]">
                    {cmd.description}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* @file Mention Menu */}
        {atQuery !== null && atFiles.length > 0 && (
          <div
            style={{ boxShadow: "var(--shadow-popover)" }}
            className="absolute right-0 bottom-full left-0 z-30 mb-2 overflow-hidden rounded-xl bg-[var(--bg-elevated)] p-1"
          >
            <div className="max-h-56 overflow-y-auto">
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
                      ? "bg-[var(--bg-surface-active)] text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                  }`}
                >
                  <FileCode className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" strokeWidth={1.65} />
                  <span className="truncate">{file.relativePath}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Model Popover */}
        {modelPopoverOpen && (
          <div
            style={{ boxShadow: "var(--shadow-popover)" }}
            className="absolute bottom-full left-0 z-30 mb-2 w-[340px] overflow-hidden rounded-xl bg-[var(--bg-elevated)]"
          >
            <div className="border-b border-[var(--border-subtle)] p-2">
              <div className="relative">
                <Search
                  className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
                  strokeWidth={1.65}
                />
                <input
                  type="text"
                  autoFocus
                  value={modelSearch}
                  onChange={(e) => setModelSearch(e.target.value)}
                  placeholder="Search models…"
                  className="w-full rounded-lg bg-[var(--bg-surface-hover)] py-1.5 pr-2.5 pl-8 text-[12px] text-[var(--text-primary)] outline-none"
                />
              </div>
            </div>
            <div className="max-h-72 overflow-y-auto p-1.5">
              {filteredModels.length === 0 ? (
                <div className="py-6 text-center text-xs text-[var(--text-muted)]">
                  No models loaded yet
                </div>
              ) : (
                filteredModels.map(([provider, models]) => (
                  <div key={provider} className="mb-1.5">
                    <div className="px-2 py-1 text-[10.5px] font-medium text-[var(--text-muted)]">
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
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12px] transition ${
                            active
                              ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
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
          <div
            style={{ boxShadow: "var(--shadow-popover)" }}
            className="absolute bottom-full left-36 z-30 mb-2 w-40 overflow-hidden rounded-xl bg-[var(--bg-elevated)] p-1"
          >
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
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-[12px] transition ${
                    active
                      ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                  }`}
                >
                  <span className="capitalize">{lvl}</span>
                  {active && <span className="h-1.5 w-1.5 rounded-full bg-[var(--text-primary)]" />}
                </button>
              );
            })}
          </div>
        )}

        {/* Mode Popover */}
        {modePopoverOpen && (
          <div
            style={{ boxShadow: "var(--shadow-popover)" }}
            className="absolute bottom-full left-56 z-30 mb-2 w-60 overflow-hidden rounded-xl bg-[var(--bg-elevated)] p-1"
          >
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
                  className={`flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left transition ${
                    active ? "bg-[var(--bg-surface-active)]" : "hover:bg-[var(--bg-surface-hover)]"
                  }`}
                >
                  <span className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--text-primary)]">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: meta.dot }} />
                    {meta.label}
                  </span>
                  <span className="pl-3 text-[11px] text-[var(--text-muted)]">{meta.desc}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Workflows Popover */}
        {workflowPopoverOpen && (
          <div
            style={{ boxShadow: "var(--shadow-popover)" }}
            className="absolute right-10 bottom-full z-30 mb-2 w-72 overflow-hidden rounded-xl bg-[var(--bg-elevated)] p-1"
          >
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

        {/* Crafted Floating Composer Surface */}
        <div
          style={{ boxShadow: "var(--shadow-composer)" }}
          className={`rounded-2xl border bg-[var(--bg-elevated)] transition-colors ${
            dragOver
              ? "border-[var(--status-blue)]"
              : "border-[var(--border-default)] focus-within:border-[var(--border-strong)]"
          }`}
        >
          {images.length > 0 && (
            <div className="flex flex-wrap gap-2 px-3.5 pt-3">
              {images.map((img) => (
                <div
                  key={img.id}
                  className="relative flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-1 pr-2"
                >
                  <img
                    src={img.dataUrl}
                    alt={img.name}
                    className="h-8 w-8 rounded object-cover"
                  />
                  <span className="max-w-[110px] truncate font-mono text-[10.5px] text-[var(--text-secondary)]">
                    {img.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setImages((prev) => prev.filter((x) => x.id !== img.id))}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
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
                  ? "Message to steer, or ⌥Enter to queue…"
                  : "Ask anything…  / commands  @ files"
                : "Connect a model account to start…"
            }
            className="w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[14px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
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

          {/* Whisper-quiet borderless footer strip */}
          <div className="flex items-center justify-between px-3 pb-2.5 pt-1">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const next = !modelPopoverOpen;
                  closeAllPopovers();
                  setModelPopoverOpen(next);
                }}
                className="inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[12px] font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <span className="max-w-[160px] truncate">
                  {ompState.model?.name || ompState.model?.id || "Select model"}
                </span>
                <ChevronDown className="h-3 w-3 opacity-60" strokeWidth={1.7} />
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !effortPopoverOpen;
                  closeAllPopovers();
                  setEffortPopoverOpen(next);
                }}
                title="Reasoning effort"
                className="inline-flex h-7 items-center rounded-lg px-2 text-[12px] capitalize text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                {ompState.thinkingLevel || "auto"}
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !modePopoverOpen;
                  closeAllPopovers();
                  setModePopoverOpen(next);
                }}
                title="Permission mode (⇧Tab)"
                className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-[12px] text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: modeMeta.dot }}
                />
                <span>{modeMeta.label}</span>
              </button>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  const next = !workflowPopoverOpen;
                  closeAllPopovers();
                  setWorkflowPopoverOpen(next);
                }}
                title="Workflows"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <Sparkles className="h-3.5 w-3.5" strokeWidth={1.65} />
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Attach image"
                className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <Paperclip className="h-3.5 w-3.5" strokeWidth={1.65} />
              </button>

              {isStreaming && composerDraft.trim() && (
                <button
                  type="button"
                  onClick={() => void handleSubmit("follow_up")}
                  title="Queue follow-up (⌥Enter)"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <ListPlus className="h-3.5 w-3.5" strokeWidth={1.7} />
                </button>
              )}

              {isStreaming ? (
                <button
                  type="button"
                  onClick={() =>
                    composerDraft.trim() ? void handleSubmit("steer") : void abortTurn()
                  }
                  title={composerDraft.trim() ? "Steer agent" : "Stop (Esc)"}
                  className="ml-1 flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent-bg)] text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
                >
                  {composerDraft.trim() ? (
                    <CornerDownLeft className="h-3.5 w-3.5" strokeWidth={2} />
                  ) : (
                    <Square className="h-2.5 w-2.5 fill-current" />
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    (!composerDraft.trim() && images.length === 0) ||
                    connectionStatus !== "ready"
                  }
                  onClick={() => void handleSubmit("prompt")}
                  title="Send (Enter)"
                  className="ml-1 flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent-bg)] text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-25"
                >
                  <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.1} />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
