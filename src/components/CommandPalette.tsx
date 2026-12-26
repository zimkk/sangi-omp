import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  FileCode,
  FolderOpen,
  Globe,
  Layers,
  MessageSquare,
  Moon,
  Plus,
  Search,
  Settings,
  Shield,
  Sliders,
  Sparkles,
  Sun,
  Terminal,
  Zap,
  Bot,
  Workflow,
} from "lucide-react";
import { useApp } from "../store/useAppStore";
import { useCover } from "../lib/covers";
import { searchWorkspaceFiles } from "../lib/tauri";
import { baseName } from "../lib/format";
import { projectFolder } from "../lib/projects";
import { modelSelector, providerLabel } from "../lib/modelPicker";
import { shortcut } from "../lib/platform";
import type { WorkspaceFileEntry } from "../types/omp";

interface PaletteItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Extra words the search matches, such as a model ID. */
  keywords?: string;
  run: () => unknown;
}

export function CommandPalette() {
  const {
    setCommandPaletteOpen,
    theme,
    toggleTheme,
    openNewTab,
    startFreshSession,
    addWorkspaceViaDialog,
    setTerminalOpen,
    browser,
    setInspectorOpen,
    setInspectorTab,
    setMainView,
    openSettings,
    cyclePermissionMode,
    permissionMode,
    exportActiveSessionMarkdown,
    savedSessions,
    resumeSavedSession,
    availableCommands,
    availableModels,
    selectModel,
    workflows,
    sendPrompt,
    activeWorkspace,
    insertIntoComposer,
  } = useApp();

  const cover = useRef<HTMLDivElement>(null);
  useCover(cover);
  const { supported: hasBrowser, setOpen: setBrowserOpen } = browser;
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const [files, setFiles] = useState<WorkspaceFileEntry[]>([]);

  useEffect(() => {
    if (!activeWorkspace || query.trim().length < 2) {
      setFiles([]);
      return;
    }
    let active = true;
    searchWorkspaceFiles(activeWorkspace, query.trim(), 8)
      .then((res) => {
        if (active) setFiles(res);
      })
      .catch(() => {
        if (active) setFiles([]);
      });
    return () => {
      active = false;
    };
  }, [activeWorkspace, query]);

  const items = useMemo<PaletteItem[]>(() => {
    const base: PaletteItem[] = [
      {
        id: "act-new-tab",
        group: "Actions",
        label: "New parallel session tab",
        hint: shortcut("⌘T"),
        icon: Plus,
        run: () => openNewTab(),
      },
      {
        id: "act-fresh",
        group: "Actions",
        label: "Clear & start fresh session in current tab",
        hint: shortcut("⌘N"),
        icon: Sparkles,
        run: () => startFreshSession(),
      },
      {
        id: "act-folder",
        group: "Actions",
        label: "Open workspace folder…",
        icon: FolderOpen,
        run: () => addWorkspaceViaDialog(),
      },
      {
        id: "act-manage-accounts",
        group: "Settings & Agents",
        label: "Settings → Accounts, OAuth & Local LLMs",
        hint: shortcut("⌘M"),
        icon: Sliders,
        run: () => openSettings("accounts"),
      },
      {
        id: "act-manage-tools",
        group: "Settings & Agents",
        label: "Settings → Tools & Extensions (MCP, Skills, Workflows)",
        icon: Sparkles,
        run: () => openSettings("tools"),
      },
      {
        id: "act-manage-appearance",
        group: "Settings & Agents",
        label: "Settings → Appearance, Brand Accent & Voxel Watermark",
        icon: Layers,
        run: () => openSettings("appearance"),
      },
      {
        id: "act-manage-terminal",
        group: "Settings & Agents",
        label: "Settings → Terminal (sangi://shell)",
        icon: Terminal,
        run: () => openSettings("terminal"),
      },
      {
        id: "act-manage-harness",
        group: "Settings & Agents",
        label: "Settings → Engine (binary, profile & environment)",
        icon: Zap,
        run: () => openSettings("harness"),
      },
      {
        id: "act-mode",
        group: "Actions",
        label: `Cycle permission mode (current: ${permissionMode})`,
        hint: shortcut("⇧Tab"),
        icon: Shield,
        run: () => cyclePermissionMode(),
      },
      {
        id: "act-artifacts",
        group: "Panels",
        label: "Open Plan & Artifacts Inspector",
        icon: FileCode,
        run: () => {
          setInspectorTab("plan");
          setInspectorOpen(true);
        },
      },
      {
        id: "act-agents",
        group: "Panels",
        label: "Show Agents (all sessions and subagents)",
        icon: Bot,
        run: () => {
          setInspectorTab("agents");
          setInspectorOpen(true);
        },
      },
      {
        id: "act-board",
        group: "Panels",
        label: "Open Board (sessions by status, compare models)",
        icon: Workflow,
        run: () => setMainView("board"),
      },
      {
        id: "act-flow",
        group: "Panels",
        label: "Open Flow Designer (live view of agents)",
        icon: Workflow,
        run: () => setMainView("flow"),
      },
      {
        id: "act-terminal",
        group: "Panels",
        label: "Toggle Integrated PTY Terminal",
        hint: shortcut("⌘J"),
        icon: Terminal,
        run: () => setTerminalOpen((v) => !v),
      },
      ...(hasBrowser
        ? [
            {
              id: "act-browser",
              group: "Panels",
              label: "Toggle Browser",
              hint: shortcut("⌘⇧B"),
              keywords: "web page preview localhost",
              icon: Globe,
              run: () => setBrowserOpen((v) => !v),
            },
          ]
        : []),
      {
        id: "act-export",
        group: "Actions",
        label: "Export current session to Markdown…",
        icon: Download,
        run: async () => {
          await exportActiveSessionMarkdown();
        },
      },
      {
        id: "act-theme",
        group: "Preferences",
        label: `Switch to ${theme === "dark" ? "Light" : "Dark"} theme`,
        icon: theme === "dark" ? Sun : Moon,
        run: () => toggleTheme(),
      },
      {
        id: "act-settings",
        group: "Preferences",
        label: "Open Sangi Settings",
        hint: shortcut("⌘,"),
        icon: Settings,
        run: () => openSettings("general"),
      },
    ];

    const wfItems: PaletteItem[] = workflows.map((wf) => ({
      id: `wf-${wf.id}`,
      group: "Workflows",
      label: wf.name,
      hint: wf.description,
      icon: Zap,
      run: () => sendPrompt(wf.prompt),
    }));

    const cmdItems: PaletteItem[] = availableCommands.map((cmd) => ({
      id: `cmd-${cmd.name}`,
      group: "Commands",
      label: `/${cmd.name}`,
      hint: cmd.description,
      icon: Terminal,
      run: () => sendPrompt(`/${cmd.name}`),
    }));

    const modelItems: PaletteItem[] = availableModels.map((m) => ({
      id: `m-${m.provider}-${m.id}`,
      group: "Switch Model",
      label: m.name || m.id,
      hint: providerLabel(m.provider),
      keywords: modelSelector(m),
      icon: Layers,
      run: () => selectModel(m.provider, m.id),
    }));

    const sessItems: PaletteItem[] = savedSessions.slice(0, 15).map((s) => ({
      id: `s-${s.path}`,
      group: "Resume Session (New Tab)",
      label: s.title,
      hint: s.cwd ? baseName(projectFolder(s.cwd)) : undefined,
      icon: MessageSquare,
      run: () => resumeSavedSession(s, true),
    }));

    const fileItems: PaletteItem[] = files.map((f) => ({
      id: `f-${f.relativePath}`,
      group: "Mention File",
      label: `@${f.relativePath}`,
      hint: "Insert into composer",
      icon: FileCode,
      run: () => insertIntoComposer(`@${f.relativePath}`),
    }));

    const all = [...base, ...wfItems, ...fileItems, ...cmdItems, ...modelItems, ...sessItems];
    if (!query.trim()) return all.slice(0, 40);
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return all
      .filter((item) => {
        const text =
          `${item.label} ${item.group} ${item.hint ?? ""} ${item.keywords ?? ""}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .slice(0, 80);
  }, [
    addWorkspaceViaDialog,
    availableCommands,
    availableModels,
    cyclePermissionMode,
    exportActiveSessionMarkdown,
    files,
    hasBrowser,
    insertIntoComposer,
    openSettings,
    openNewTab,
    permissionMode,
    query,
    resumeSavedSession,
    savedSessions,
    selectModel,
    sendPrompt,
    setBrowserOpen,
    setInspectorOpen,
    setInspectorTab,
    setTerminalOpen,
    startFreshSession,
    theme,
    toggleTheme,
    workflows,
  ]);

  useEffect(() => {
    setSelected(0);
  }, [query]);

  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${selected}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const execute = (item: PaletteItem | undefined) => {
    if (!item) return;
    setCommandPaletteOpen(false);
    void item.run();
  };

  return (
    <div
      ref={cover}
      onClick={() => setCommandPaletteOpen(false)}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[12vh] backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[600px] overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-elevated)] shadow-2xl"
      >
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--text-muted)]" />
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSelected((i) => (i + 1) % Math.max(1, items.length));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSelected((i) => (i - 1 + Math.max(1, items.length)) % Math.max(1, items.length));
              } else if (e.key === "Enter") {
                e.preventDefault();
                execute(items[selected]);
              }
            }}
            placeholder="Type a command, workflow, model, session, or file…"
            className="flex-1 bg-transparent text-lead text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
          />
          <kbd className="rounded border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono text-micro text-[var(--text-muted)]">
            ESC
          </kbd>
        </div>

        <div ref={listRef} className="max-h-[380px] overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              No matching commands found.
            </div>
          ) : (
            items.map((item, idx) => {
              const Icon = item.icon;
              const prevGroup = idx > 0 ? items[idx - 1].group : null;
              const showGroup = item.group !== prevGroup;
              return (
                <React.Fragment key={item.id}>
                  {showGroup && (
                    <div className="mt-1.5 px-2.5 py-1 font-mono text-micro uppercase tracking-wider text-[var(--text-muted)] first:mt-0">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    data-index={idx}
                    onMouseMove={() => idx !== selected && setSelected(idx)}
                    onClick={() => execute(item)}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-body transition ${
                      idx === selected
                        ? "bg-[var(--bg-surface-hover)] text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)]"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                      <span className="truncate font-medium">{item.label}</span>
                    </div>
                    {item.hint && (
                      <span className="max-w-[45%] shrink-0 truncate font-mono text-caption text-[var(--text-muted)]">
                        {item.hint}
                      </span>
                    )}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
