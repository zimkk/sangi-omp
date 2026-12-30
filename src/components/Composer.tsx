import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronDown,
  CornerDownLeft,
  FileCode,
  Film,
  ListPlus,
  Loader2,
  Paperclip,
  Sparkles,
  Square,
  SquareMousePointer,
  X,
} from "lucide-react";
import { agentTitle, parseReport } from "../lib/localAgents";
import { useApp } from "../store/useAppStore";
import { pickFiles, searchWorkspaceFiles } from "../lib/tauri";
import { shortcut } from "../lib/platform";
import { isImeKey } from "../lib/input";
import { ModelPicker } from "./ModelPicker";
import { splitPicked, withPicked } from "../lib/browser";
import { withoutNote } from "../lib/planChat";
import { PopoverPanel, useDismiss } from "./Popover";
import { ProjectBar } from "./ProjectBar";
import {
  detectAtMentionQuery,
  detectSlashQuery,
  fileMention,
  shouldSubmitComposerKey,
} from "../lib/ompProtocol";
import type {
  ImageAttachment,
  PermissionMode,
  SlashCommand,
  WorkspaceFileEntry,
} from "../types/omp";

const FALLBACK_COMMANDS: SlashCommand[] = [
  { name: "model", description: "Show or switch current model", source: "builtin" },
  { name: "effort", description: "Set reasoning effort level", source: "builtin" },
  { name: "compact", description: "Compact conversation context", source: "builtin" },
  { name: "context", description: "Show context token usage", source: "builtin" },
  { name: "tools", description: "Show enabled tools", source: "builtin" },
  { name: "usage", description: "Show token usage & limits", source: "builtin" },
  { name: "commit", description: "Commit agent changes", source: "builtin" },
  { name: "review", description: "Launch interactive code review", source: "custom" },
  { name: "mcp", description: "Manage MCP servers", source: "builtin" },
  { name: "todo", description: "Manage session todo list", source: "builtin" },
  { name: "fast", description: "Toggle fast priority tier", source: "builtin" },
  { name: "slow", description: "Toggle slow/flex mode", source: "builtin" },
];

const MODE_META: Record<PermissionMode, { label: string; desc: string; dot: string }> = {
  ask: { label: "Ask", desc: "Confirm edits, shell commands, and starting agents", dot: "var(--text-muted)" },
  plan: { label: "Plan", desc: "Read-only planning before editing", dot: "var(--status-blue)" },
  auto_edits: { label: "Auto-edits", desc: "Accept file edits in this workspace", dot: "var(--status-green)" },
  yolo: { label: "Bypass", desc: "Run every tool without asking", dot: "var(--status-amber)" },
};

const VIDEO_EXTENSIONS = ["mp4", "mov", "mkv", "webm", "m4v", "avi", "wmv"];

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

type Popover = "model" | "effort" | "mode" | "workflows";

/** An agent's report waits here like a message of the user. */
const queuedText = (text: string) => {
  const report = parseReport(text);
  if (report) return `Report of ${agentTitle({ id: report.agentId, local: true })}`;
  const message = splitPicked(withoutNote(text));
  return message.text || message.labels.join(", ");
};

export function Composer({ started }: { started: boolean }) {
  const {
    composerDraft,
    composerImages: images,
    setComposerImages: setImages,
    setComposerDraft,
    sendPrompt,
    abortTurn,
    ompState,
    switchingModel,
    availableCommands,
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
  const footerRef = useRef<HTMLDivElement>(null);
  const suggestionsRef = useRef<HTMLDivElement>(null);
  const [popover, setPopover] = useState<Popover | null>(null);

  const [dragOver, setDragOver] = useState(false);
  const [attachNote, setAttachNote] = useState<string | null>(null);

  const [atQuery, setAtQuery] = useState<string | null>(null);
  const [atFiles, setAtFiles] = useState<WorkspaceFileEntry[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const isStreaming = Boolean(ompState.isStreaming);
  const commandsList = availableCommands.length > 0 ? availableCommands : FALLBACK_COMMANDS;

  const isReady = connectionStatus === "ready";
  const hasContent = Boolean(composerDraft.trim()) || images.length > 0;

  const togglePopover = (name: Popover) => setPopover((cur) => (cur === name ? null : name));
  const closePopover = () => {
    setPopover(null);
    textareaRef.current?.focus();
  };

  useDismiss(footerRef, popover !== null, (byKey) => {
    setPopover(null);
    if (byKey) textareaRef.current?.focus();
  });

  const slashQuery = useMemo(() => detectSlashQuery(composerDraft), [composerDraft]);

  const matchingCommands = useMemo(() => {
    if (slashQuery === null) return [];
    const rank = (c: SlashCommand) => {
      const name = c.name.toLowerCase();
      if (name === slashQuery) return 0;
      if (name.startsWith(slashQuery)) return 1;
      if (name.includes(slashQuery)) return 2;
      return c.description?.toLowerCase().includes(slashQuery) ? 3 : 4;
    };
    return commandsList
      .map((c) => ({ c, rank: rank(c) }))
      .filter((x) => x.rank < 4)
      .sort((a, b) => a.rank - b.rank)
      .map((x) => x.c);
  }, [commandsList, slashQuery]);

  useEffect(() => setSelectedIndex(0), [slashQuery]);

  useEffect(() => {
    suggestionsRef.current?.children[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  useEffect(() => {
    const q = detectAtMentionQuery(composerDraft);
    if (q !== null) {
      setAtQuery(q);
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

  const hint =
    connectionStatus === "ready"
      ? isStreaming
        ? `Message to steer, or ${shortcut("⌥Enter")} to queue…`
        : "Ask Sangi, @ for files, / for commands"
      : connectionStatus === "connecting"
        ? "Starting Sangi…"
        : "Sangi is not connected";

  // As tall as its text, which also wraps anew when the width changes
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    let width = -1;
    const fit = () => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      el.style.height = "auto";
      el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [composerDraft, hint]);

  const attachFiles = async (fileList: FileList | File[]) => {
    const loaded: ImageAttachment[] = [];
    const skipped: string[] = [];
    for (const f of Array.from(fileList)) {
      const img = await readFileAsImage(f);
      if (img) loaded.push(img);
      else skipped.push(f.name);
    }
    // The page never learns where a dropped file is, and omp reads other files from disk
    setAttachNote(
      skipped.length > 0
        ? `Only images can be dropped here. Add ${skipped.join(", ")} with the film button, or type @ for project files.`
        : null
    );
    if (loaded.length > 0) {
      setImages((prev) => [...prev, ...loaded]);
    }
  };

  const attachVideos = async () => {
    try {
      const paths = await pickFiles("Videos", VIDEO_EXTENSIONS);
      if (paths.length === 0) return;
      setAttachNote(null);
      setComposerDraft((prev) => `${prev && !/\s$/.test(prev) ? `${prev} ` : prev}${paths.map(fileMention).join(" ")} `);
      textareaRef.current?.focus();
    } catch (err) {
      setAttachNote(err instanceof Error ? err.message : String(err));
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
      prev.replace(/(^|\s)@[A-Za-z0-9_./\\-]*$/, (_, space: string) => `${space}${fileMention(file.relativePath)} `)
    );
    setAtQuery(null);
    setSelectedIndex(0);
    textareaRef.current?.focus();
  };

  const handleSubmit = async (mode: "prompt" | "steer" | "follow_up" = "prompt") => {
    const text = composerDraft.trim();
    if (!hasContent || !isReady) return;
    const attached = [...images];
    setComposerDraft("");
    setImages([]);
    setAttachNote(null);
    setAtQuery(null);
    setPopover(null);
    const elements = attached.flatMap((img) => img.element ?? []);
    if (!(await sendPrompt(withPicked(text, elements), mode, attached))) {
      // Hand the message back, unless something new was typed meanwhile
      setComposerDraft((cur) => cur || text);
      setImages((cur) => (cur.length > 0 ? cur : attached));
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeKey(e)) return;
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
      const highlighted = matchingCommands[selectedIndex] ?? matchingCommands[0];
      // A command typed out in full is sent by Enter like any other message
      const typedInFull = highlighted.name.toLowerCase() === slashQuery;
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !typedInFull)) {
        e.preventDefault();
        applySlashCommand(highlighted);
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

    const wantsSend = shouldSubmitComposerKey(
      e.key,
      e.shiftKey,
      e.metaKey,
      e.ctrlKey,
      settings.sendWithCmdEnter
    );

    if (wantsSend) {
      e.preventDefault();
      if (isStreaming) {
        void handleSubmit(e.altKey ? "follow_up" : "steer");
      } else {
        void handleSubmit("prompt");
      }
    }
  };

  const thinkingLevels = ompState.thinkingLevels ?? [
    "off",
    "auto",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ];
  const effort = ompState.configuredThinkingLevel || ompState.thinkingLevel || "auto";
  const effortLabel =
    effort === "auto" && ompState.thinkingLevel && ompState.thinkingLevel !== "auto"
      ? `auto · ${ompState.thinkingLevel}`
      : effort;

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
      className={`relative z-20 shrink-0 px-5 pt-1 pb-2 ${started ? "bg-[var(--bg-canvas)]" : ""}`}
    >
      <div className="relative mx-auto max-w-[var(--chat-width,760px)]">
        {attachNote && (
          <div role="status" className="mb-2 text-body text-[var(--status-amber)]">
            {attachNote}
          </div>
        )}

        {/* Queued Follow-ups */}
        {queuedPrompts.length > 0 && (
          <div className="mb-2 space-y-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2">
            {queuedPrompts.map((q) => (
              <div
                key={q.id}
                className="flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-body"
              >
                <span className="min-w-0 flex-1 truncate text-[var(--text-secondary)]">
                  <span className="mr-2 font-mono text-micro text-[var(--text-muted)]">
                    {q.queue === "steering" ? "steering" : "queued"}
                  </span>
                  {queuedText(q.text)}
                </span>
                <button
                  type="button"
                  title="Remove from queue"
                  onClick={() => removeQueuedPrompt(q.id)}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="relative">
          {/* Slash Command Menu */}
          {slashQuery !== null && matchingCommands.length > 0 && (
            <PopoverPanel ownKeys className="w-full p-1">
              <div ref={suggestionsRef} className="max-h-[min(15rem,calc(var(--popover-max)-0.5rem))] overflow-y-auto">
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
                    <span className="font-mono text-body font-medium text-[var(--text-primary)]">
                      /{cmd.name}
                    </span>
                    <span className="max-w-[58%] truncate text-caption text-[var(--text-muted)]">
                      {cmd.description}
                    </span>
                  </button>
                ))}
              </div>
            </PopoverPanel>
          )}

          {/* @file Mention Menu */}
          {atQuery !== null && atFiles.length > 0 && (
            <PopoverPanel ownKeys className="w-full p-1">
              <div ref={suggestionsRef} className="max-h-[min(14rem,calc(var(--popover-max)-0.5rem))] overflow-y-auto">
                {atFiles.map((file, idx) => (
                  <button
                    key={file.relativePath}
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applyFileMention(file);
                    }}
                    className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left font-mono text-body transition ${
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
            </PopoverPanel>
          )}

          {/* Crafted Floating Composer Surface */}
          <div
            style={{ boxShadow: "var(--shadow-composer)" }}
            className={`rounded-[22px] border bg-[var(--bg-elevated)] transition-colors ${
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
                    {img.base64 && (
                      <img
                        src={img.dataUrl}
                        alt={img.name}
                        className="h-7 w-7 rounded object-cover"
                      />
                    )}
                    {img.element && (
                      <SquareMousePointer
                        className="h-3.5 w-3.5 shrink-0 text-[var(--brand)]"
                        strokeWidth={1.7}
                      />
                    )}
                    <span
                      title={img.element?.selector}
                      className={`truncate text-micro text-[var(--text-secondary)] ${img.element ? "max-w-[200px]" : "max-w-[110px] font-mono"}`}
                    >
                      {img.name}
                    </span>
                    <button
                      type="button"
                      aria-label={`Remove ${img.name}`}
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
              placeholder={hint}
              aria-label="Message"
              data-composer=""
              autoFocus
              className="sangi-quiet-focus w-full resize-none bg-transparent px-4 pt-3 pb-2 text-[15px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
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
            <div
              ref={footerRef}
              className="flex flex-wrap items-center justify-between gap-y-1.5 px-3 pt-1 pb-2"
            >
              <div className="flex max-w-full min-w-0 items-center gap-1">
                <div className="relative min-w-0">
                  <button
                    type="button"
                    aria-haspopup="listbox"
                    aria-expanded={popover === "model"}
                    title={
                      ompState.model
                        ? `Model: ${ompState.model.provider}/${ompState.model.id}`
                        : "Select model"
                    }
                    onClick={() => togglePopover("model")}
                    className="flex h-7 max-w-full items-center gap-1 rounded-lg px-2 text-body font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <span className="max-w-[200px] min-w-0 truncate">
                      {ompState.model?.name || ompState.model?.id || "Select model"}
                    </span>
                    {switchingModel ? (
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin opacity-60" strokeWidth={1.7} />
                    ) : (
                      <ChevronDown className="h-3 w-3 shrink-0 opacity-60" strokeWidth={1.7} />
                    )}
                  </button>
                  {popover === "model" && (
                    <PopoverPanel ownKeys className="w-[380px]">
                      <ModelPicker onClose={closePopover} />
                    </PopoverPanel>
                  )}
                </div>

                {thinkingLevels.length > 0 && (
                  <div className="relative shrink-0">
                    <button
                      type="button"
                      disabled={!isReady}
                      aria-haspopup="menu"
                      aria-expanded={popover === "effort"}
                      onClick={() => togglePopover("effort")}
                      title="Reasoning effort"
                      className="inline-flex h-7 items-center rounded-lg px-2 text-body whitespace-nowrap text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      <span className="inline-block first-letter:uppercase">{effortLabel}</span>
                    </button>
                    {popover === "effort" && (
                      <PopoverPanel className="w-40 p-1">
                        {thinkingLevels.map((lvl) => (
                          <button
                            key={lvl}
                            type="button"
                            data-item
                            role="menuitemradio"
                            aria-checked={effort === lvl}
                            onClick={() => {
                              void selectThinkingLevel(lvl);
                              closePopover();
                            }}
                            className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-body transition ${
                              effort === lvl
                                ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                                : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                            }`}
                          >
                            <span className="capitalize">{lvl}</span>
                            {effort === lvl && (
                              <span className="h-1.5 w-1.5 rounded-full bg-[var(--text-primary)]" />
                            )}
                          </button>
                        ))}
                      </PopoverPanel>
                    )}
                  </div>
                )}

                <div className="relative shrink-0">
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={popover === "mode"}
                    onClick={() => togglePopover("mode")}
                    data-permission={permissionMode}
                    title={`${modeMeta.desc} (${shortcut("⇧Tab")})`}
                    className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-body whitespace-nowrap text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: modeMeta.dot }}
                    />
                    <span>{modeMeta.label}</span>
                  </button>
                  {popover === "mode" && (
                    <PopoverPanel className="w-60 p-1">
                      {(["ask", "plan", "auto_edits", "yolo"] as PermissionMode[]).map((m) => {
                        const meta = MODE_META[m];
                        return (
                          <button
                            key={m}
                            type="button"
                            data-item
                            role="menuitemradio"
                            aria-checked={permissionMode === m}
                            onClick={() => {
                              setPermissionMode(m);
                              closePopover();
                            }}
                            className={`flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left transition ${
                              permissionMode === m
                                ? "bg-[var(--bg-surface-active)]"
                                : "hover:bg-[var(--bg-surface-hover)]"
                            }`}
                          >
                            <span className="flex items-center gap-1.5 text-body font-medium text-[var(--text-primary)]">
                              <span
                                className="h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: meta.dot }}
                              />
                              {meta.label}
                            </span>
                            <span className="pl-3 text-caption text-[var(--text-muted)]">
                              {meta.desc}
                            </span>
                          </button>
                        );
                      })}
                    </PopoverPanel>
                  )}
                </div>
              </div>

              <div className="ml-auto flex shrink-0 items-center gap-1">
                <div className="relative">
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={popover === "workflows"}
                    onClick={() => togglePopover("workflows")}
                    title="Workflows"
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <Sparkles className="h-3.5 w-3.5" strokeWidth={1.65} />
                  </button>
                  {popover === "workflows" && (
                    <PopoverPanel align="right" className="w-72 p-1">
                      <div className="space-y-0.5">
                        {workflows.length === 0 && (
                          <div className="px-2.5 py-4 text-center text-caption text-[var(--text-muted)]">
                            No workflows yet
                          </div>
                        )}
                        {workflows.map((wf) => (
                          <button
                            key={wf.id}
                            type="button"
                            data-item
                            disabled={!isReady}
                            onClick={() => {
                              closePopover();
                              void sendPrompt(wf.prompt);
                            }}
                            className="flex w-full flex-col rounded-lg px-2.5 py-1.5 text-left hover:bg-[var(--bg-surface-hover)] disabled:opacity-50"
                          >
                            <span className="text-body font-medium text-[var(--text-primary)]">
                              {wf.name}
                            </span>
                            <span className="w-full truncate text-caption text-[var(--text-muted)]">
                              {wf.description}
                            </span>
                          </button>
                        ))}
                      </div>
                    </PopoverPanel>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Attach image"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <Paperclip className="h-3.5 w-3.5" strokeWidth={1.65} />
                </button>
                <button
                  type="button"
                  onClick={() => void attachVideos()}
                  title="Attach video. Agents check frames from it"
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                >
                  <Film className="h-3.5 w-3.5" strokeWidth={1.65} />
                </button>

                {isStreaming && hasContent && (
                  <button
                    type="button"
                    onClick={() => void handleSubmit("follow_up")}
                    title={`Queue follow-up (${shortcut("⌥Enter")})`}
                    className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-secondary)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                  >
                    <ListPlus className="h-3.5 w-3.5" strokeWidth={1.7} />
                  </button>
                )}

                {isStreaming ? (
                  <button
                    type="button"
                    onClick={() =>
                      hasContent ? void handleSubmit("steer") : void abortTurn()
                    }
                    title={hasContent ? "Steer agent" : "Stop (Esc)"}
                    className="sangi-ring relative ml-1 flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent-bg)] text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
                  >
                    {hasContent ? (
                      <CornerDownLeft className="h-3.5 w-3.5" strokeWidth={2} />
                    ) : (
                      <Square className="h-2.5 w-2.5 fill-current" />
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!hasContent || !isReady}
                    onClick={() => void handleSubmit("prompt")}
                    title={`Send (${settings.sendWithCmdEnter ? shortcut("⌘Enter") : "Enter"})`}
                    className="ml-1 flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent-bg)] text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-25"
                  >
                    <ArrowUp className="h-3.5 w-3.5" strokeWidth={2.1} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        <ProjectBar />
      </div>
    </div>
  );
}
