import React, { useMemo, useState } from "react";
import {
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  GitBranch,
  Info,
  KeyRound,
  Keyboard,
  Monitor,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Shield,
  Sliders,
  Sun,
  Terminal,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { useApp, type SettingsSection } from "../store/useAppStore";
import { ompDetect } from "../lib/tauri";
import { parseExtraEnv } from "../lib/format";
import { SangiVoxelLogo } from "./SangiLogo";
import { AccountsPanel } from "./AccountsPanel";
import {
  McpSettingsPanel,
  MemoryWorkflowsPanel,
  SkillsSettingsPanel,
  WorktreesSettingsPanel,
} from "./WorkspaceSettingsPanels";
import type {
  AppSettings,
  BrandAccent,
  OmpDetectResult,
  PermissionMode,
  ThemePreference,
  WatermarkIntensity,
} from "../types/omp";

interface NavItem {
  id: SettingsSection;
  group: string;
  label: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: "general",
    group: "Preferences",
    label: "General",
    keywords: "general composer enter send export reset workspace",
    icon: Sliders,
  },
  {
    id: "appearance",
    group: "Preferences",
    label: "Appearance",
    keywords: "theme dark light system accent ember color voxel watermark font size density",
    icon: Palette,
  },
  {
    id: "terminal",
    group: "Preferences",
    label: "Terminal",
    keywords: "terminal shell pty cursor bar block underline blink font banner",
    icon: Terminal,
  },
  {
    id: "accounts",
    group: "AI & Agents",
    label: "Accounts & Local LLMs",
    keywords: "auto detect claude codex oauth subscription login ollama lm studio local llm model roles smol slow plan preset",
    icon: KeyRound,
  },
  {
    id: "permissions",
    group: "AI & Agents",
    label: "Permissions & Safety",
    keywords: "permissions ask plan auto edits yolo bypass lsp pty offline approvals security",
    icon: Shield,
  },
  {
    id: "memory",
    group: "AI & Agents",
    label: "Memory & Workflows",
    keywords: "memory jobs workflows templates import claude codex antigravity",
    icon: Brain,
  },
  {
    id: "mcp",
    group: "Extensions",
    label: "MCP Servers",
    keywords: "mcp model context protocol servers tools stdio sse http",
    icon: Server,
  },
  {
    id: "skills",
    group: "Extensions",
    label: "Skills & Rules",
    keywords: "skills skill.md agents.md claude.md instructions rules",
    icon: BookOpen,
  },
  {
    id: "worktrees",
    group: "Extensions",
    label: "Git Worktrees",
    keywords: "git worktree branch parallel tabs",
    icon: GitBranch,
  },
  {
    id: "developer",
    group: "Extensions",
    label: "Developer (omp)",
    keywords: "developer harness omp binary path profile env environment variables",
    icon: Cpu,
  },
  {
    id: "shortcuts",
    group: "Reference",
    label: "Shortcuts",
    keywords: "keyboard shortcuts hotkeys keybindings",
    icon: Keyboard,
  },
  {
    id: "about",
    group: "Reference",
    label: "About Sangi-omj",
    keywords: "about version rust tauri bun github",
    icon: Info,
  },
];

const ACCENTS: Array<{ id: BrandAccent; label: string; hex: string }> = [
  { id: "ember", label: "Ember", hex: "#e86f4a" },
  { id: "amber", label: "Amber", hex: "#e5a03d" },
  { id: "jade", label: "Jade", hex: "#34d399" },
  { id: "cobalt", label: "Cobalt", hex: "#5b9cf6" },
  { id: "mono", label: "Monochrome", hex: "#a1a1aa" },
];

const SHORTCUT_GROUPS = [
  {
    title: "Navigation",
    items: [
      { keys: ["⌘", "K"], desc: "Open global command palette" },
      { keys: ["⌘", "M"], desc: "Open Control Center (Accounts, MCP, Skills)" },
      { keys: ["⌘", ","], desc: "Open Settings" },
      { keys: ["⌘", "B"], desc: "Toggle left sidebar" },
      { keys: ["⌘", "I"], desc: "Toggle right inspector (Git, Plan, Files, Session)" },
      { keys: ["⌘", "J"], desc: "Toggle integrated Sangi terminal" },
    ],
  },
  {
    title: "Sessions & Tabs",
    items: [
      { keys: ["⌘", "T"], desc: "Open new parallel omp tab" },
      { keys: ["⌘", "W"], desc: "Close active tab" },
      { keys: ["⌘", "N"], desc: "Clear & start fresh session in current tab" },
    ],
  },
  {
    title: "Composer & Agent",
    items: [
      { keys: ["⇧", "Tab"], desc: "Cycle permission mode (Ask → Plan → Auto-edits → Bypass)" },
      { keys: ["/"], desc: "Open live omp slash command menu" },
      { keys: ["@"], desc: "Fuzzy-search & attach workspace file" },
      { keys: ["!"], desc: "Run inline shell command via omp bash" },
      { keys: ["⌥", "Enter"], desc: "Queue follow-up prompt while streaming" },
      { keys: ["Esc"], desc: "Stop / abort active generation" },
    ],
  },
];

function ToggleSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer items-center rounded-full transition-colors"
      style={{
        backgroundColor: checked ? "var(--brand)" : "var(--border-default)",
      }}
    >
      <span
        className={`inline-block h-[16px] w-[16px] rounded-full bg-white shadow-xs transition-transform ${
          checked ? "translate-x-[19px]" : "translate-x-[3px]"
        }`}
      />
    </button>
  );
}

function SettingCard({
  title,
  description,
  children,
}: {
  title?: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
      {(title || description) && (
        <div className="border-b border-[var(--border-subtle)] px-4 py-3">
          {title && (
            <div className="text-[13px] font-medium text-[var(--text-primary)]">{title}</div>
          )}
          {description && (
            <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">{description}</div>
          )}
        </div>
      )}
      <div className="divide-y divide-[var(--border-subtle)]">{children}</div>
    </div>
  );
}

function SettingRow({
  title,
  description,
  control,
}: {
  title: string;
  description?: string;
  control: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3.5">
      <div className="min-w-0">
        <div className="text-[12.5px] font-medium text-[var(--text-primary)]">{title}</div>
        {description && (
          <div className="mt-0.5 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
            {description}
          </div>
        )}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

export function SettingsModal() {
  const {
    settings,
    updateSettings,
    setSettingsOpen,
    settingsSection,
    setSettingsSection,
    reconnectOmp,
    ompDetectInfo,
    setPermissionMode,
    exportActiveSessionMarkdown,
    sendPrompt,
  } = useApp();

  const section = settingsSection;
  const setSection = setSettingsSection;
  const [navSearch, setNavSearch] = useState("");
  const [needsReconnect, setNeedsReconnect] = useState(false);

  // Developer tab local helpers
  const [probe, setProbe] = useState<OmpDetectResult | null>(ompDetectInfo);
  const [probing, setProbing] = useState(false);
  const [envRows, setEnvRows] = useState<Array<{ key: string; value: string }>>(() => {
    const parsed = parseExtraEnv(settings.extraEnvText);
    const entries = Object.entries(parsed).map(([key, value]) => ({ key, value }));
    return entries.length > 0 ? entries : [];
  });
  const [showSecrets, setShowSecrets] = useState(false);

  const patchSetting = <K extends keyof AppSettings>(
    key: K,
    value: AppSettings[K],
    affectsOmpProcess = false
  ) => {
    updateSettings({ ...settings, [key]: value });
    if (affectsOmpProcess) {
      setNeedsReconnect(true);
    }
  };

  const syncEnvRows = (rows: Array<{ key: string; value: string }>) => {
    setEnvRows(rows);
    const serialized = rows
      .filter((r) => r.key.trim())
      .map((r) => `${r.key.trim()}=${r.value}`)
      .join("\n");
    patchSetting("extraEnvText", serialized, true);
  };

  const handleDetectOmp = async () => {
    setProbing(true);
    try {
      setProbe(await ompDetect(settings.ompPath || undefined));
    } finally {
      setProbing(false);
    }
  };

  const handleApplyReconnect = async () => {
    setNeedsReconnect(false);
    await reconnectOmp();
  };

  const filteredNav = useMemo(() => {
    const q = navSearch.trim().toLowerCase();
    if (!q) return NAV_ITEMS;
    return NAV_ITEMS.filter(
      (n) =>
        n.label.toLowerCase().includes(q) ||
        n.group.toLowerCase().includes(q) ||
        n.keywords.toLowerCase().includes(q)
    );
  }, [navSearch]);

  const activeNav = NAV_ITEMS.find((n) => n.id === section) ?? NAV_ITEMS[0];

  return (
    <div
      onClick={() => setSettingsOpen(false)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-5 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ boxShadow: "var(--shadow-popover)" }}
        className="flex h-[82vh] w-full max-w-[940px] overflow-hidden rounded-2xl bg-[var(--bg-surface)]"
      >
        {/* Left Claude-Desktop-Style Categorized Sidebar */}
        <aside className="flex w-[228px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-rail)] p-3 select-none">
          <div className="flex items-center gap-2 px-2 pt-1 pb-3">
            <SangiVoxelLogo className="h-5 w-5 shrink-0" />
            <span className="text-[13.5px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              Settings
            </span>
          </div>

          <div className="relative mb-3">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
              strokeWidth={1.65}
            />
            <input
              type="text"
              value={navSearch}
              onChange={(e) => setNavSearch(e.target.value)}
              placeholder="Find a setting"
              className="w-full rounded-lg bg-[var(--bg-surface-hover)] py-1.5 pr-2.5 pl-8 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:ring-1 focus:ring-[var(--border-strong)]"
            />
          </div>

          <nav className="flex-1 space-y-0.5 overflow-y-auto">
            {filteredNav.map((item, idx) => {
              const Icon = item.icon;
              const prevGroup = idx > 0 ? filteredNav[idx - 1].group : null;
              const showGroup = item.group !== prevGroup;
              const active = section === item.id;
              return (
                <React.Fragment key={item.id}>
                  {showGroup && (
                    <div className="mt-3 px-2.5 py-1 text-[10.5px] font-medium text-[var(--text-muted)] first:mt-0">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[12.5px] transition ${
                      active
                        ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {active && (
                      <span
                        className="absolute top-2 bottom-2 left-0 w-[2px] rounded-full"
                        style={{ backgroundColor: "var(--brand)" }}
                      />
                    )}
                    <Icon
                      className="h-[14px] w-[14px] shrink-0"
                      strokeWidth={1.65}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                </React.Fragment>
              );
            })}
          </nav>

          <div className="mt-2 border-t border-[var(--border-subtle)] pt-2.5 px-2 font-mono text-[10.5px] text-[var(--text-muted)]">
            Sangi-omj v0.1.0
          </div>
        </aside>

        {/* Right Structured Settings Content Pane */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
          {/* Header */}
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-6">
            <div>
              <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                {activeNav.label}
              </h2>
            </div>

            <div className="flex items-center gap-2">
              {needsReconnect && (
                <button
                  type="button"
                  onClick={() => void handleApplyReconnect()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-bg)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
                >
                  <RefreshCw className="h-3 w-3" />
                  Apply & Restart omp
                </button>
              )}
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" strokeWidth={1.7} />
              </button>
            </div>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 overflow-y-auto px-6 py-5">
            <div className="mx-auto max-w-[640px] space-y-5">
              {/* 1. GENERAL */}
              {section === "general" && (
                <>
                  <SettingCard
                    title="Composer & Messaging"
                    description="Control how prompts are submitted and formatted."
                  >
                    <SettingRow
                      title="Require ⌘Enter to send messages"
                      description="When enabled, pressing Enter inserts a newline and ⌘Enter submits."
                      control={
                        <ToggleSwitch
                          checked={settings.sendWithCmdEnter}
                          onChange={(v) => patchSetting("sendWithCmdEnter", v)}
                        />
                      }
                    />
                    <SettingRow
                      title="Default reasoning effort"
                      description="Applied to new omp sessions when supported by the selected model."
                      control={
                        <select
                          value={settings.defaultThinking}
                          onChange={(e) =>
                            patchSetting("defaultThinking", e.target.value, true)
                          }
                          className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none"
                        >
                          <option value="">Provider default</option>
                          <option value="auto">auto</option>
                          <option value="off">off</option>
                          <option value="low">low</option>
                          <option value="medium">medium</option>
                          <option value="high">high</option>
                          <option value="xhigh">xhigh</option>
                          <option value="max">max</option>
                        </select>
                      }
                    />
                  </SettingCard>

                  <SettingCard
                    title="Session Data & Quick Actions"
                    description="Export transcripts or open ecosystem managers."
                  >
                    <SettingRow
                      title="Export active session transcript"
                      description="Saves the current conversation, thinking blocks, and tool calls to Markdown."
                      control={
                        <button
                          type="button"
                          onClick={() => void exportActiveSessionMarkdown()}
                          className="rounded-lg border border-[var(--border-default)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                        >
                          Export .md
                        </button>
                      }
                    />
                    <SettingRow
                      title="MCP Servers, Skills & Worktrees"
                      description="Manage project & global MCP configs, SKILL.md files, and AGENTS.md rules."
                      control={
                        <button
                          type="button"
                          onClick={() => setSection("mcp")}
                          className="rounded-lg border border-[var(--border-default)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                        >
                          Manage MCP
                        </button>
                      }
                    />
                  </SettingCard>
                </>
              )}

              {/* 2. APPEARANCE */}
              {section === "appearance" && (
                <>
                  {/* Visual Theme Picker (Claude Desktop style) */}
                  <SettingCard
                    title="Theme"
                    description="Choose how Sangi-omj adapts to your desktop environment."
                  >
                    <div className="grid grid-cols-3 gap-3 p-4">
                      {(
                        [
                          {
                            id: "dark",
                            label: "Obsidian Dark",
                            icon: Moon,
                            bg: "#0b0a0d",
                            rail: "#070609",
                            bar: "#26232b",
                          },
                          {
                            id: "light",
                            label: "Alabaster Light",
                            icon: Sun,
                            bg: "#faf9f6",
                            rail: "#f1efe9",
                            bar: "#dedad2",
                          },
                          {
                            id: "system",
                            label: "Match System",
                            icon: Monitor,
                            bg: "linear-gradient(135deg, #0b0a0d 50%, #faf9f6 50%)",
                            rail: "#18161d",
                            bar: "#8a837b",
                          },
                        ] as Array<{
                          id: ThemePreference;
                          label: string;
                          icon: React.ComponentType<{ className?: string }>;
                          bg: string;
                          rail: string;
                          bar: string;
                        }>
                      ).map((opt) => {
                        const active = settings.themePreference === opt.id;
                        const Icon = opt.icon;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => patchSetting("themePreference", opt.id)}
                            className={`flex flex-col overflow-hidden rounded-xl border p-2 text-left transition ${
                              active
                                ? "border-[var(--brand)] bg-[var(--brand-soft)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-default)]"
                            }`}
                          >
                            <div
                              style={{ background: opt.bg }}
                              className="mb-2 flex h-14 w-full overflow-hidden rounded-lg border border-black/15"
                            >
                              <div
                                style={{ backgroundColor: opt.rail }}
                                className="h-full w-6 border-r border-white/10"
                              />
                              <div className="flex flex-1 flex-col justify-between p-2">
                                <div
                                  style={{ backgroundColor: opt.bar }}
                                  className="h-1.5 w-10 rounded-full opacity-75"
                                />
                                <div
                                  style={{ backgroundColor: "var(--brand)" }}
                                  className="ml-auto h-2 w-5 rounded-full"
                                />
                              </div>
                            </div>
                            <div className="flex items-center justify-between px-0.5 text-[12px] font-medium text-[var(--text-primary)]">
                              <span className="flex items-center gap-1.5">
                                <Icon className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                                {opt.label}
                              </span>
                              {active && (
                                <Check className="h-3.5 w-3.5" style={{ color: "var(--brand)" }} />
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </SettingCard>

                  {/* Brand Accent Swatches */}
                  <SettingCard
                    title="Brand Accent & Voxel Core"
                    description="Tint active states, cursor, and the isometric voxel emblem."
                  >
                    <div className="flex flex-wrap items-center gap-2 p-4">
                      {ACCENTS.map((acc) => {
                        const active = settings.brandAccent === acc.id;
                        return (
                          <button
                            key={acc.id}
                            type="button"
                            onClick={() => patchSetting("brandAccent", acc.id)}
                            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition ${
                              active
                                ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--text-primary)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-default)]"
                            }`}
                          >
                            <span
                              className="h-3 w-3 rounded-full"
                              style={{ backgroundColor: acc.hex }}
                            />
                            <span>{acc.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </SettingCard>

                  {/* Animated Voxel Background Watermark */}
                  <SettingCard
                    title="Chat Background Watermark"
                    description="Configure the faded isometric voxel loop behind your conversation."
                  >
                    <SettingRow
                      title="Show voxel watermark"
                      description="Display the subtle Sangi-omj isometric voxel emblem on the chat canvas."
                      control={
                        <ToggleSwitch
                          checked={settings.watermarkEnabled}
                          onChange={(v) => patchSetting("watermarkEnabled", v)}
                        />
                      }
                    />
                    <SettingRow
                      title="Harmonic floating animation loop"
                      description="Gently levitate voxel facets; speeds up softly while omp streams."
                      control={
                        <ToggleSwitch
                          checked={settings.watermarkAnimated}
                          onChange={(v) => patchSetting("watermarkAnimated", v)}
                        />
                      }
                    />
                    <SettingRow
                      title="Watermark intensity"
                      description="Balance subtle presence against maximum contrast."
                      control={
                        <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5">
                          {(["subtle", "balanced", "vivid"] as WatermarkIntensity[]).map((lvl) => (
                            <button
                              key={lvl}
                              type="button"
                              onClick={() => patchSetting("watermarkIntensity", lvl)}
                              className={`rounded-md px-2.5 py-1 text-[11.5px] capitalize transition ${
                                settings.watermarkIntensity === lvl
                                  ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              }`}
                            >
                              {lvl}
                            </button>
                          ))}
                        </div>
                      }
                    />
                  </SettingCard>

                  {/* Typography & Density */}
                  <SettingCard
                    title="Typography & Spacing"
                    description="Tune reading scale for prose and conversation rhythm."
                  >
                    <SettingRow
                      title="Chat text size"
                      description={`Current: ${settings.chatFontSize}px`}
                      control={
                        <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 font-mono text-[11px]">
                          {[13, 14.5, 15.5, 16.5].map((sz) => (
                            <button
                              key={sz}
                              type="button"
                              onClick={() => patchSetting("chatFontSize", sz)}
                              className={`rounded-md px-2 py-1 transition ${
                                settings.chatFontSize === sz
                                  ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              }`}
                            >
                              {sz}px
                            </button>
                          ))}
                        </div>
                      }
                    />
                    <SettingRow
                      title="Conversation density"
                      description="Adjust vertical spacing between turns."
                      control={
                        <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[11.5px]">
                          {(["comfortable", "compact"] as const).map((d) => (
                            <button
                              key={d}
                              type="button"
                              onClick={() => patchSetting("messageDensity", d)}
                              className={`rounded-md px-2.5 py-1 capitalize transition ${
                                settings.messageDensity === d
                                  ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              }`}
                            >
                              {d}
                            </button>
                          ))}
                        </div>
                      }
                    />
                  </SettingCard>
                </>
              )}

              {/* 3. TERMINAL */}
              {section === "terminal" && (
                <SettingCard
                  title="sangi://shell Terminal"
                  description="Customize the integrated cross-platform Rust PTY drawer (⌘J)."
                >
                  <SettingRow
                    title="Cursor style"
                    description="Rendered in your active Sangi-omj brand accent."
                    control={
                      <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-[11.5px]">
                        {(["bar", "block", "underline"] as const).map((style) => (
                          <button
                            key={style}
                            type="button"
                            onClick={() => patchSetting("terminalCursorStyle", style)}
                            className={`rounded-md px-2.5 py-1 capitalize transition ${
                              settings.terminalCursorStyle === style
                                ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {style}
                          </button>
                        ))}
                      </div>
                    }
                  />
                  <SettingRow
                    title="Cursor blink"
                    description="Enable subtle cursor blinking inside shell tabs."
                    control={
                      <ToggleSwitch
                        checked={settings.terminalCursorBlink}
                        onChange={(v) => patchSetting("terminalCursorBlink", v)}
                      />
                    }
                  />
                  <SettingRow
                    title="Terminal font size"
                    description={`Geist Mono at ${settings.terminalFontSize}px`}
                    control={
                      <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 font-mono text-[11px]">
                        {[11.5, 12.5, 13.5, 14.5].map((sz) => (
                          <button
                            key={sz}
                            type="button"
                            onClick={() => patchSetting("terminalFontSize", sz)}
                            className={`rounded-md px-2 py-1 transition ${
                              settings.terminalFontSize === sz
                                ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {sz}px
                          </button>
                        ))}
                      </div>
                    }
                  />
                  <SettingRow
                    title="Show branded shell banner"
                    description="Print the subtle ◆ sangi://shell workspace line when spawning new shell tabs."
                    control={
                      <ToggleSwitch
                        checked={settings.terminalShowBanner}
                        onChange={(v) => patchSetting("terminalShowBanner", v)}
                      />
                    }
                  />
                </SettingCard>
              )}

              {/* 4. ACCOUNTS & MODELS */}
              {section === "accounts" && (
                <div className="space-y-5">
                  <AccountsPanel />

                  <SettingCard
                    title="OMP Role Models & Presets"
                    description="Optional specialized role overrides passed when starting omp."
                  >
                    <div className="grid grid-cols-2 gap-3 p-4">
                      <div>
                        <label className="mb-1 block font-mono text-[11px] text-[var(--text-muted)]">
                          --smol (fast / cheap)
                        </label>
                        <input
                          type="text"
                          value={settings.smolModel}
                          onChange={(e) => patchSetting("smolModel", e.target.value, true)}
                          placeholder="e.g. haiku, gemini-flash"
                          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-mono text-[11px] text-[var(--text-muted)]">
                          --slow (deep reasoning)
                        </label>
                        <input
                          type="text"
                          value={settings.slowModel}
                          onChange={(e) => patchSetting("slowModel", e.target.value, true)}
                          placeholder="e.g. opus, o3"
                          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-mono text-[11px] text-[var(--text-muted)]">
                          --plan (architecture)
                        </label>
                        <input
                          type="text"
                          value={settings.planModel}
                          onChange={(e) => patchSetting("planModel", e.target.value, true)}
                          placeholder="e.g. opus, sonnet"
                          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-mono text-[11px] text-[var(--text-muted)]">
                          --preset
                        </label>
                        <input
                          type="text"
                          value={settings.preset}
                          onChange={(e) => patchSetting("preset", e.target.value, true)}
                          placeholder="saved preset name"
                          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                        />
                      </div>
                    </div>
                  </SettingCard>
                </div>
              )}

              {/* 5. PERMISSIONS & SAFETY */}
              {section === "permissions" && (
                <>
                  <SettingCard
                    title="Default Permission Mode"
                    description="Controls how Sangi-omj responds when omp requests tool confirmations."
                  >
                    <div className="space-y-2 p-4">
                      {(
                        [
                          {
                            id: "ask",
                            title: "Ask before acting (Recommended)",
                            desc: "Prompts you interactively before edits and shell commands execute.",
                          },
                          {
                            id: "plan",
                            title: "Plan mode",
                            desc: "Read-only exploration and planning until you approve execution.",
                          },
                          {
                            id: "auto_edits",
                            title: "Auto-accept file edits",
                            desc: "Automatically approves file edits & writes while still confirming shell commands.",
                          },
                          {
                            id: "yolo",
                            title: "Bypass all confirmations",
                            desc: "Automatically approves all interactive confirmations. Use in trusted sandboxes or worktrees.",
                          },
                        ] as Array<{ id: PermissionMode; title: string; desc: string }>
                      ).map((opt) => {
                        const active = settings.defaultPermissionMode === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              patchSetting("defaultPermissionMode", opt.id);
                              setPermissionMode(opt.id);
                            }}
                            className={`flex w-full items-start justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left transition ${
                              active
                                ? "border-[var(--brand)] bg-[var(--brand-soft)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--border-default)]"
                            }`}
                          >
                            <div>
                              <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                                {opt.title}
                              </div>
                              <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                                {opt.desc}
                              </div>
                            </div>
                            {active && (
                              <Check
                                className="mt-0.5 h-4 w-4 shrink-0"
                                style={{ color: "var(--brand)" }}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </SettingCard>

                  <SettingCard
                    title="Runtime Capabilities"
                    description="Toggle built-in harness subsystems passed to omp on launch."
                  >
                    <SettingRow
                      title="Language Server Protocol (LSP)"
                      description="Enable workspace diagnostics, go-to-definition, and import-safe refactors."
                      control={
                        <ToggleSwitch
                          checked={!settings.noLsp}
                          onChange={(enabled) => patchSetting("noLsp", !enabled, true)}
                        />
                      }
                    />
                    <SettingRow
                      title="Interactive PTY Bash"
                      description="Run omp's bash tool inside a pseudo-terminal (--no-pty disables)."
                      control={
                        <ToggleSwitch
                          checked={!settings.noPty}
                          onChange={(enabled) => patchSetting("noPty", !enabled, true)}
                        />
                      }
                    />
                    <SettingRow
                      title="Restrict auxiliary services (--offline)"
                      description="Restrict judge/spotlight auxiliary calls strictly to your active model provider."
                      control={
                        <ToggleSwitch
                          checked={settings.offline}
                          onChange={(v) => patchSetting("offline", v, true)}
                        />
                      }
                    />
                    <SettingRow
                      title="Forget remembered file & folder approvals"
                      description="Clear all previously remembered 'Ask and remember' tool approvals in omp."
                      control={
                        <button
                          type="button"
                          onClick={() => {
                            setSettingsOpen(false);
                            void sendPrompt("/forget-approvals");
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] px-3 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Reset approvals
                        </button>
                      }
                    />
                  </SettingCard>
                </>
              )}

              {/* 6. MEMORY & WORKFLOWS */}
              {section === "memory" && <MemoryWorkflowsPanel />}

              {/* 7. MCP SERVERS */}
              {section === "mcp" && <McpSettingsPanel />}

              {/* 8. SKILLS & RULES */}
              {section === "skills" && <SkillsSettingsPanel />}

              {/* 9. GIT WORKTREES */}
              {section === "worktrees" && <WorktreesSettingsPanel />}

              {/* 10. DEVELOPER (OMP) */}
              {section === "developer" && (
                <>
                  <SettingCard
                    title="Oh My Pi (omp) Binary & Profile"
                    description="Configure how Sangi-omj discovers and spawns omp --mode rpc-ui."
                  >
                    <div className="space-y-3 p-4">
                      <div>
                        <label className="mb-1.5 block text-[12px] font-medium text-[var(--text-primary)]">
                          Binary path{" "}
                          <span className="font-normal text-[var(--text-muted)]">
                            (leave blank to auto-detect)
                          </span>
                        </label>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={settings.ompPath}
                            onChange={(e) => patchSetting("ompPath", e.target.value, true)}
                            placeholder="Auto-detect (~/.local/bin/omp or PATH)"
                            className="flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                          />
                          <button
                            type="button"
                            onClick={() => void handleDetectOmp()}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 ${probing ? "animate-spin" : ""}`} />
                            Verify
                          </button>
                        </div>

                        {probe && (
                          <div className="mt-2 flex items-center gap-1.5 font-mono text-[11px]">
                            {probe.found ? (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-green)]" />
                                <span className="text-[var(--text-secondary)]">
                                  {probe.version || "omp"} · {probe.path}
                                </span>
                              </>
                            ) : (
                              <>
                                <XCircle className="h-3.5 w-3.5 text-[var(--status-red)]" />
                                <span className="text-[var(--status-red)]">{probe.error}</span>
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      <div>
                        <label className="mb-1.5 block text-[12px] font-medium text-[var(--text-primary)]">
                          Isolated OMP Profile (`--profile`)
                        </label>
                        <input
                          type="text"
                          value={settings.profile}
                          onChange={(e) => patchSetting("profile", e.target.value, true)}
                          placeholder="default (shared ~/.omp/agent)"
                          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-1.5 font-mono text-[12px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                        />
                      </div>
                    </div>
                  </SettingCard>

                  {/* Structured Environment Variables Editor */}
                  <SettingCard
                    title="Environment Overrides"
                    description="Inject optional environment variables into spawned omp processes."
                  >
                    <div className="space-y-2.5 p-4">
                      <div className="flex items-center justify-between">
                        <span className="text-[11.5px] text-[var(--text-muted)]">
                          {envRows.length} variable{envRows.length === 1 ? "" : "s"} configured
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setShowSecrets((v) => !v)}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                          >
                            {showSecrets ? (
                              <EyeOff className="h-3 w-3" />
                            ) : (
                              <Eye className="h-3 w-3" />
                            )}
                            {showSecrets ? "Mask" : "Reveal"}
                          </button>
                          <button
                            type="button"
                            onClick={() => syncEnvRows([...envRows, { key: "", value: "" }])}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                          >
                            <Plus className="h-3 w-3" />
                            Add variable
                          </button>
                        </div>
                      </div>

                      {envRows.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-[var(--border-subtle)] py-4 text-center text-[11.5px] text-[var(--text-muted)]">
                          No overrides — omp uses your OAuth vault and shell environment automatically.
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          {envRows.map((row, idx) => (
                            <div key={idx} className="flex items-center gap-2">
                              <input
                                type="text"
                                value={row.key}
                                onChange={(e) => {
                                  const next = envRows.map((r, i) =>
                                    i === idx ? { ...r, key: e.target.value } : r
                                  );
                                  syncEnvRows(next);
                                }}
                                placeholder="ENV_KEY"
                                className="w-44 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text-primary)] outline-none"
                              />
                              <input
                                type={showSecrets ? "text" : "password"}
                                value={row.value}
                                onChange={(e) => {
                                  const next = envRows.map((r, i) =>
                                    i === idx ? { ...r, value: e.target.value } : r
                                  );
                                  syncEnvRows(next);
                                }}
                                placeholder="value"
                                className="flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--text-primary)] outline-none"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  syncEnvRows(envRows.filter((_, i) => i !== idx))
                                }
                                className="rounded-md p-1.5 text-[var(--text-muted)] hover:text-[var(--status-red)]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </SettingCard>
                </>
              )}

              {/* 7. KEYBOARD SHORTCUTS */}
              {section === "shortcuts" && (
                <div className="space-y-4">
                  {SHORTCUT_GROUPS.map((grp) => (
                    <SettingCard key={grp.title} title={grp.title}>
                      {grp.items.map((item) => (
                        <div
                          key={item.desc}
                          className="flex items-center justify-between px-4 py-2.5 text-[12.5px]"
                        >
                          <span className="text-[var(--text-secondary)]">{item.desc}</span>
                          <div className="flex items-center gap-1">
                            {item.keys.map((k) => (
                              <kbd
                                key={k}
                                className="min-w-[24px] rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-center font-mono text-[11px] text-[var(--text-primary)]"
                              >
                                {k}
                              </kbd>
                            ))}
                          </div>
                        </div>
                      ))}
                    </SettingCard>
                  ))}
                </div>
              )}

              {/* 8. ABOUT */}
              {section === "about" && (
                <div className="flex flex-col items-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-6 py-10 text-center">
                  <SangiVoxelLogo className="mb-4 h-16 w-16" animated />
                  <h3 className="text-[18px] font-semibold tracking-[-0.025em] text-[var(--text-primary)]">
                    Sangi-omj
                  </h3>
                  <p className="mt-0.5 text-[12.5px]" style={{ color: "var(--brand)" }}>
                    sangi oh meri jaan
                  </p>
                  <p className="mt-3 max-w-[380px] text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
                    Cross-platform Rust desktop workspace for Oh My Pi (omp) with native PTY terminals, VS Code Source Control, OAuth subscriptions, and local LLM auto-discovery.
                  </p>

                  <div className="mt-6 grid w-full max-w-[400px] grid-cols-2 gap-2 text-left font-mono text-[11px]">
                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                      <div className="text-[var(--text-muted)]">App Version</div>
                      <div className="mt-0.5 text-[var(--text-primary)]">v0.1.0</div>
                    </div>
                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                      <div className="text-[var(--text-muted)]">OMP Harness</div>
                      <div className="mt-0.5 truncate text-[var(--text-primary)]">
                        {ompDetectInfo?.version || "auto"}
                      </div>
                    </div>
                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                      <div className="text-[var(--text-muted)]">Core Stack</div>
                      <div className="mt-0.5 text-[var(--text-primary)]">Rust · Tauri v2 · Bun</div>
                    </div>
                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
                      <div className="text-[var(--text-muted)]">Repository</div>
                      <div className="mt-0.5 truncate text-[var(--text-primary)]">
                        zimkk/sangi-omj
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
