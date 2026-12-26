import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Blocks,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Keyboard,
  Monitor,
  Moon,
  Palette,
  Plus,
  RefreshCw,
  RotateCcw,
  RefreshCcwDot,
  Search,
  Sliders,
  Sun,
  Terminal,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { useApp, type SettingsSection } from "../store/useAppStore";
import { ompDetect, ompInstallCli, openExternalUrl } from "../lib/tauri";
import { parseExtraEnv } from "../lib/format";
import { modelSelector, providerLabel } from "../lib/modelPicker";
import { shortcut } from "../lib/platform";
import { useCover } from "../lib/covers";
import { SangiVoxelLogo } from "./SangiLogo";
import { AccountsPanel } from "./AccountsPanel";
import { ProjectSettingsPanel } from "./ProjectSettings";
import { LayoutSettings } from "./LayoutSettings";
import { BrowserSettings } from "./BrowserSettings";
import { cleanVersion } from "../lib/updates";
import { UpdatesPanel } from "./Updates";
import { useUpdates } from "../store/useUpdates";
import { ToolsExtensionsPanel } from "./WorkspaceSettingsPanels";
import type {
  AppSettings,
  BrandAccent,
  ModelInfo,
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
    group: "Workspace",
    label: "General",
    keywords: "general permissions ask plan auto bypass composer enter thinking export shortcuts browser sites cookies sign-ins",
    icon: Sliders,
  },
  {
    id: "project",
    group: "Workspace",
    label: "Project",
    keywords: "project folder instructions agents.md claude.md memory remember lessons worktree isolation",
    icon: BookOpen,
  },
  {
    id: "appearance",
    group: "Workspace",
    label: "Appearance",
    keywords: "theme dark light system accent ember color voxel watermark font size density layout resize zoom scale width sidebar inspector panels reset",
    icon: Palette,
  },
  {
    id: "terminal",
    group: "Workspace",
    label: "Terminal",
    keywords: "terminal shell pty cursor bar block underline blink font banner",
    icon: Terminal,
  },
  {
    id: "accounts",
    group: "AI & Engine",
    label: "Accounts & Models",
    keywords: "auto detect claude codex google antigravity agy copilot oauth subscription login ollama lm studio local llm models.yml smol slow plan preset",
    icon: KeyRound,
  },
  {
    id: "tools",
    group: "AI & Engine",
    label: "Tools & Extensions",
    keywords: "mcp servers skills skill.md agents.md claude.md instructions rules workflows templates",
    icon: Blocks,
  },
  {
    id: "harness",
    group: "AI & Engine",
    label: "Engine",
    keywords: "harness omp oh my pi binary path profile lsp pty offline env environment variables restart",
    icon: Cpu,
  },
  {
    id: "updates",
    group: "AI & Engine",
    label: "Updates",
    keywords: "update upgrade version release new latest check omp cli app",
    icon: RefreshCcwDot,
  },
];

const ACCENTS: Array<{ id: BrandAccent; label: string; hex: string }> = [
  { id: "ember", label: "Ember", hex: "#e86f4a" },
  { id: "amber", label: "Amber", hex: "#e5a03d" },
  { id: "jade", label: "Jade", hex: "#34d399" },
  { id: "cobalt", label: "Cobalt", hex: "#5b9cf6" },
  { id: "mono", label: "Mono", hex: "#a1a1aa" },
];

const PERMISSION_MODES: Array<{ id: PermissionMode; label: string; desc: string }> = [
  { id: "ask", label: "Ask", desc: "Confirm before edits, shell commands, and starting agents" },
  { id: "plan", label: "Plan", desc: "Read-only exploration until you approve" },
  { id: "auto_edits", label: "Auto-edits", desc: "Accept file edits in the workspace; confirm the rest" },
  { id: "yolo", label: "Bypass", desc: "Run every tool without asking" },
];

const MOD_KEY = shortcut("⌘").replace("+", "");
const SHIFT_KEY = shortcut("⇧").replace("+", "");

const SHORTCUTS = [
  { keys: [MOD_KEY, "K"], desc: "Command palette" },
  { keys: [MOD_KEY, ","], desc: "Settings" },
  { keys: [MOD_KEY, "M"], desc: "Accounts & Models" },
  { keys: [MOD_KEY, "B"], desc: "Toggle sidebar" },
  { keys: [MOD_KEY, "I"], desc: "Toggle inspector (Git / Plan / Files / Agents)" },
  { keys: [MOD_KEY, "J"], desc: "Toggle terminal" },
  { keys: [MOD_KEY, SHIFT_KEY, "B"], desc: "Toggle browser" },
  { keys: [MOD_KEY, SHIFT_KEY, "O"], desc: "Board of all sessions" },
  { keys: [MOD_KEY, "T"], desc: "New tab" },
  { keys: [MOD_KEY, "+"], desc: "Zoom in" },
  { keys: [MOD_KEY, "-"], desc: "Zoom out" },
  { keys: [MOD_KEY, "0"], desc: "Reset zoom" },
  { keys: [SHIFT_KEY, "Tab"], desc: "Cycle permission mode" },
  { keys: ["Esc"], desc: "Stop generation" },
];

export function ToggleSwitch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40"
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

export function SettingCard({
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
            <div className="text-body font-medium text-[var(--text-primary)]">{title}</div>
          )}
          {description && (
            <div className="mt-0.5 text-caption text-[var(--text-muted)]">{description}</div>
          )}
        </div>
      )}
      <div className="divide-y divide-[var(--border-subtle)]">{children}</div>
    </div>
  );
}

/** A number of 0 or more, applied when the field is left or Enter is pressed. */
function NumberField({
  label,
  value,
  step,
  max,
  onChange,
}: {
  label: string;
  value: number;
  step: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <input
      key={value}
      type="number"
      aria-label={label}
      min={0}
      max={max}
      step={step}
      defaultValue={value}
      onBlur={(e) => {
        const next = Math.min(max, Math.max(0, Number(e.target.value) || 0));
        e.target.value = String(next);
        if (next !== value) onChange(next);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      className="w-20 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2 py-1 text-right font-mono text-body text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
    />
  );
}

export function SettingRow({
  title,
  description,
  control,
  dimmed,
}: {
  title: string;
  description?: string;
  control: React.ReactNode;
  dimmed?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-4 px-4 py-3.5 transition-opacity ${
        dimmed ? "opacity-45" : ""
      }`}
    >
      <div className="min-w-0">
        <div className="text-body font-medium text-[var(--text-primary)]">{title}</div>
        {description && (
          <div className="mt-0.5 text-caption leading-relaxed text-[var(--text-muted)]">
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
    browser,
    settings,
    updateSettings,
    setSettingsOpen,
    settingsSection,
    setSettingsSection,
    reconnectOmp,
    ompDetectInfo,
    connectionStatus,
    setPermissionMode,
    selectThinkingLevel,
    exportActiveSessionMarkdown,
    sendPrompt,
    availableModels,
  } = useApp();

  const section = settingsSection;
  const setSection = setSettingsSection;
  const [navSearch, setNavSearch] = useState("");
  const [needsReconnect, setNeedsReconnect] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Harness tab helpers
  const [probe, setProbe] = useState<OmpDetectResult | null>(ompDetectInfo);
  const [probing, setProbing] = useState(false);
  const [installingOmp, setInstallingOmp] = useState(false);
  const [installMsg, setInstallMsg] = useState<string | null>(null);
  const [envRows, setEnvRows] = useState<Array<{ key: string; value: string }>>(() =>
    Object.entries(parseExtraEnv(settings.extraEnvText)).map(([key, value]) => ({ key, value }))
  );
  const [showSecrets, setShowSecrets] = useState(false);

  useEffect(() => {
    setProbe(ompDetectInfo);
  }, [ompDetectInfo]);

  const { checkNow: checkForUpdates, app: appUpdateState } = useUpdates();
  const modelsByProvider = useMemo(() => {
    const byProvider = new Map<string, ModelInfo[]>();
    for (const m of availableModels) {
      byProvider.set(m.provider, [...(byProvider.get(m.provider) ?? []), m]);
    }
    return Array.from(byProvider);
  }, [availableModels]);

  const cover = useRef<HTMLDivElement>(null);
  useCover(cover);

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
    setInstallMsg(null);
    try {
      setProbe(await ompDetect(settings.ompPath || undefined));
    } finally {
      setProbing(false);
    }
  };

  const handleInstallOrUpdateOmp = async () => {
    if (probe?.found) {
      setSettingsSection("updates");
      void checkForUpdates();
      return;
    }
    setInstallingOmp(true);
    setInstallMsg("Installing the engine…");
    try {
      const res = await ompInstallCli();
      setProbe(res);
      setInstallMsg(`✓ Ready (${res.path || "found"})`);
      await reconnectOmp();
    } catch (err) {
      setInstallMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setInstallingOmp(false);
    }
  };

  const handleApplyReconnect = async () => {
    setReconnecting(true);
    try {
      setNeedsReconnect(false);
      await reconnectOmp();
    } finally {
      setReconnecting(false);
    }
  };

  const handleExport = async () => {
    setExportStatus("Exporting…");
    try {
      const saved = await exportActiveSessionMarkdown();
      setExportStatus(saved ? `Saved: ${saved}` : "Copied / downloaded");
      setTimeout(() => setExportStatus(null), 3500);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : "Export failed");
    }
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
  const activePermDesc =
    PERMISSION_MODES.find((m) => m.id === settings.defaultPermissionMode)?.desc ?? "";

  return (
    <div
      ref={cover}
      onClick={() => setSettingsOpen(false)}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-5 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{ boxShadow: "var(--shadow-popover)" }}
        className="flex h-[82vh] w-full max-w-[920px] overflow-hidden rounded-2xl bg-[var(--bg-surface)]"
      >
        {/* Clean 6-item Sidebar */}
        <aside className="flex w-[220px] shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-rail)] p-3 select-none">
          <div className="flex items-center gap-2 px-2 pt-1 pb-3">
            <SangiVoxelLogo className="h-5 w-5 shrink-0" />
            <span className="text-lead font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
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
              placeholder="Filter settings"
              className="w-full rounded-lg bg-[var(--bg-surface-hover)] py-1.5 pr-2.5 pl-8 text-body text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:ring-1 focus:ring-[var(--border-strong)]"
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
                    <div className="mt-3.5 px-2.5 py-1 text-micro font-medium text-[var(--text-muted)] first:mt-0">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setSection(item.id)}
                    className={`relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-body transition ${
                      active
                        ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon className="h-[14px] w-[14px] shrink-0" strokeWidth={1.65} />
                    <span className="truncate">{item.label}</span>
                  </button>
                </React.Fragment>
              );
            })}
          </nav>

          <div className="mt-2 border-t border-[var(--border-subtle)] px-2 pt-2.5 font-mono text-micro text-[var(--text-muted)]">
            <div className="text-[var(--text-secondary)]">Sangi v{appUpdateState.current}</div>
            <div className="truncate opacity-85">
              by{" "}
              <a
                href="https://github.com/zimkk"
                onClick={(e) => {
                  e.preventDefault();
                  void openExternalUrl("https://github.com/zimkk").catch(() => {});
                }}
                rel="noreferrer"
                className="underline decoration-[var(--border-default)] underline-offset-2 hover:text-[var(--text-primary)]"
              >
                Hassan "zimkk" Nazir
              </a>
            </div>
            <div className="mt-0.5 flex items-center justify-between gap-1 opacity-70">
              <a
                href="https://github.com/zimkk/sangi-omp"
                onClick={(e) => {
                  e.preventDefault();
                  void openExternalUrl("https://github.com/zimkk/sangi-omp").catch(() => {});
                }}
                rel="noreferrer"
                className="truncate hover:text-[var(--text-primary)] hover:underline"
              >
                Source code
              </a>
            </div>
          </div>
        </aside>

        {/* Right Content Pane */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)]">
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-6">
            <h2 className="text-[15px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              {activeNav.label}
            </h2>

            <div className="flex items-center gap-2">
              {needsReconnect && (
                <button
                  type="button"
                  disabled={reconnecting}
                  onClick={() => void handleApplyReconnect()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-bg)] px-3 py-1.5 text-caption font-medium text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${reconnecting ? "animate-spin" : ""}`} />
                  {reconnecting ? "Restarting…" : "Restart session to apply"}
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

          <div className="flex-1 overflow-y-auto px-6 py-5">
            <div className="mx-auto max-w-[640px] space-y-5">
              {section === "project" && (
                <ProjectSettingsPanel onRestartNeeded={() => setNeedsReconnect(true)} />
              )}

              {/* 1. GENERAL */}
              {section === "general" && (
                <>
                  <SettingCard
                    title="Agent & Composer"
                    description="Controls tool approvals, prompt submission, and reasoning effort."
                  >
                    <SettingRow
                      title="Permission mode"
                      description={activePermDesc}
                      control={
                        <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-caption">
                          {PERMISSION_MODES.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              onClick={() => {
                                patchSetting("defaultPermissionMode", m.id);
                                setPermissionMode(m.id);
                              }}
                              className={`rounded-md px-2.5 py-1 transition ${
                                settings.defaultPermissionMode === m.id
                                  ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                      }
                    />
                    <SettingRow
                      title="Alerts"
                      description="Notify me when a session in the background finishes or needs an answer."
                      control={
                        <ToggleSwitch
                          checked={settings.notifications}
                          onChange={(v) => patchSetting("notifications", v)}
                        />
                      }
                    />
                    <SettingRow
                      title={`Require ${shortcut("⌘Enter")} to send`}
                      description={`Enter inserts a newline; ${shortcut("⌘Enter")} submits.`}
                      control={
                        <ToggleSwitch
                          checked={settings.sendWithCmdEnter}
                          onChange={(v) => patchSetting("sendWithCmdEnter", v)}
                        />
                      }
                    />
                    <SettingRow
                      title="Default reasoning effort"
                      description="Used for new sessions, and applied to the open one now."
                      control={
                        <select
                          value={settings.defaultThinking}
                          onChange={(e) => {
                            const lvl = e.target.value;
                            patchSetting("defaultThinking", lvl, false);
                            if (lvl && connectionStatus === "ready") {
                              void selectThinkingLevel(lvl);
                            }
                          }}
                          className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body text-[var(--text-primary)] outline-none"
                        >
                          <option value="">Provider default</option>
                          <option value="auto">auto</option>
                          <option value="off">off</option>
                          <option value="minimal">minimal</option>
                          <option value="low">low</option>
                          <option value="medium">medium</option>
                          <option value="high">high</option>
                          <option value="xhigh">xhigh</option>
                          <option value="max">max</option>
                        </select>
                      }
                    />
                  </SettingCard>

                  <SettingCard title="Limits">
                    <SettingRow
                      title="Spending limit per session"
                      description="In USD, subagents included. Sangi stops before the next request once it is reached. 0 is no limit."
                      control={
                        <NumberField
                          label="Spending limit per session in USD"
                          value={settings.maxCost}
                          step={0.5}
                          max={10000}
                          onChange={(v) => patchSetting("maxCost", v, true)}
                        />
                      }
                    />
                    <SettingRow
                      title="Agents at once"
                      description="How many subagents a session may run at the same time. 0 leaves it to Sangi, or 6 with a team or a plan."
                      control={
                        <NumberField
                          label="Subagents at once"
                          value={settings.maxAgents}
                          step={1}
                          max={32}
                          onChange={(v) => patchSetting("maxAgents", Math.round(v), true)}
                        />
                      }
                    />
                    <SettingRow
                      title="Agents may start agents"
                      description="Lets the agents of your team split up their own work, one level deep. Agents that may not edit files never do."
                      control={
                        <ToggleSwitch
                          checked={settings.nestedAgents}
                          onChange={(on) => patchSetting("nestedAgents", on, true)}
                        />
                      }
                    />
                  </SettingCard>

                  {browser.supported && <BrowserSettings patchSetting={patchSetting} />}

                  <SettingCard title="Session & Approvals">
                    <SettingRow
                      title="Export active session"
                      description={
                        exportStatus || "Save the current conversation and tool calls to Markdown."
                      }
                      control={
                        <button
                          type="button"
                          onClick={() => void handleExport()}
                          className="rounded-lg border border-[var(--border-default)] px-3 py-1.5 text-body font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                        >
                          Export .md
                        </button>
                      }
                    />
                    <SettingRow
                      title="Reset remembered approvals"
                      description="Clear saved file & folder tool approvals."
                      control={
                        <button
                          type="button"
                          onClick={() => {
                            setSettingsOpen(false);
                            void sendPrompt("/forget-approvals");
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] px-3 py-1.5 text-body font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Reset
                        </button>
                      }
                    />
                  </SettingCard>

                  {/* Collapsible Shortcuts Reference */}
                  <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
                    <button
                      type="button"
                      onClick={() => setShortcutsOpen((v) => !v)}
                      className="flex w-full items-center justify-between px-4 py-3 text-left transition hover:bg-[var(--bg-surface-hover)]"
                    >
                      <span className="inline-flex items-center gap-2 text-body font-medium text-[var(--text-primary)]">
                        <Keyboard className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                        Keyboard shortcuts
                      </span>
                      {shortcutsOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                      )}
                    </button>
                    {shortcutsOpen && (
                      <div className="grid grid-cols-2 gap-x-6 gap-y-2 border-t border-[var(--border-subtle)] px-4 py-3">
                        {SHORTCUTS.map((sc) => (
                          <div
                            key={sc.desc}
                            className="flex items-center justify-between text-caption"
                          >
                            <span className="text-[var(--text-secondary)]">{sc.desc}</span>
                            <span className="flex items-center gap-0.5">
                              {sc.keys.map((k) => (
                                <kbd
                                  key={k}
                                  className="min-w-[20px] rounded border border-[var(--border-default)] bg-[var(--bg-canvas)] px-1 py-0.2 text-center font-mono text-micro text-[var(--text-primary)]"
                                >
                                  {k}
                                </kbd>
                              ))}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* 2. APPEARANCE */}
              {section === "appearance" && (
                <>
                  <SettingCard title="Theme">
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
                              className="mb-2 flex h-12 w-full overflow-hidden rounded-lg border border-black/15"
                            >
                              <div
                                style={{ backgroundColor: opt.rail }}
                                className="h-full w-5 border-r border-white/10"
                              />
                              <div className="flex flex-1 flex-col justify-between p-1.5">
                                <div
                                  style={{ backgroundColor: opt.bar }}
                                  className="h-1.5 w-9 rounded-full opacity-75"
                                />
                                <div
                                  style={{ backgroundColor: "var(--brand)" }}
                                  className="ml-auto h-1.5 w-4 rounded-full"
                                />
                              </div>
                            </div>
                            <div className="flex items-center justify-between px-0.5 text-body font-medium text-[var(--text-primary)]">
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

                  <LayoutSettings />

                  <SettingCard title="Brand Accent & Voxel Watermark">
                    <div className="flex flex-wrap items-center gap-2 px-4 py-3.5">
                      {ACCENTS.map((acc) => {
                        const active = settings.brandAccent === acc.id;
                        return (
                          <button
                            key={acc.id}
                            type="button"
                            onClick={() => patchSetting("brandAccent", acc.id)}
                            className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-body font-medium transition ${
                              active
                                ? "border-[var(--brand)] bg-[var(--brand-soft)] text-[var(--text-primary)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-default)]"
                            }`}
                          >
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: acc.hex }}
                            />
                            <span>{acc.label}</span>
                          </button>
                        );
                      })}
                    </div>
                    <SettingRow
                      title="Show voxel background watermark"
                      description="Faded isometric Sangi logo on the empty start screen."
                      control={
                        <ToggleSwitch
                          checked={settings.watermarkEnabled}
                          onChange={(v) => patchSetting("watermarkEnabled", v)}
                        />
                      }
                    />
                    <SettingRow
                      title="Animate watermark loop"
                      description="Subtle harmonic float that responds while streaming."
                      dimmed={!settings.watermarkEnabled}
                      control={
                        <ToggleSwitch
                          checked={settings.watermarkAnimated}
                          disabled={!settings.watermarkEnabled}
                          onChange={(v) => patchSetting("watermarkAnimated", v)}
                        />
                      }
                    />
                    <SettingRow
                      title="Watermark intensity"
                      dimmed={!settings.watermarkEnabled}
                      control={
                        <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5">
                          {(["subtle", "balanced", "vivid"] as WatermarkIntensity[]).map((lvl) => (
                            <button
                              key={lvl}
                              type="button"
                              disabled={!settings.watermarkEnabled}
                              onClick={() => patchSetting("watermarkIntensity", lvl)}
                              className={`rounded-md px-2.5 py-1 text-caption capitalize transition disabled:cursor-not-allowed ${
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

                  <SettingCard title="Typography">
                    <SettingRow
                      title="Chat text size"
                      control={
                        <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 font-mono text-caption">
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
                      control={
                        <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-caption">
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
                  description="Applies live to open terminal tabs without restarting your shell."
                >
                  <SettingRow
                    title="Cursor style"
                    control={
                      <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-caption">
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
                    control={
                      <ToggleSwitch
                        checked={settings.terminalCursorBlink}
                        onChange={(v) => patchSetting("terminalCursorBlink", v)}
                      />
                    }
                  />
                  <SettingRow
                    title="Font size"
                    description={`Geist Mono at ${settings.terminalFontSize}px`}
                    control={
                      <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 font-mono text-caption">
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
                    title="Branded shell banner"
                    description="Show ◆ sangi://shell workspace header in newly opened shell tabs."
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
                    title="Role Models & Presets"
                    description="Optional provider/model overrides for specialized roles."
                  >
                    <datalist id="omp-models">
                      {availableModels.map((m) => (
                        <option key={modelSelector(m)} value={modelSelector(m)}>
                          {m.name || m.id}
                        </option>
                      ))}
                    </datalist>
                    <SettingRow
                      title="Default model"
                      description="The model new sessions start on. Saved threads keep their own."
                      control={
                        <select
                          value={settings.defaultModel}
                          onChange={(e) => patchSetting("defaultModel", e.target.value)}
                          className="max-w-[240px] rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body text-[var(--text-primary)] outline-none"
                        >
                          <option value="">Sangi's own default</option>
                          {settings.defaultModel &&
                            !availableModels.some(
                              (m) => modelSelector(m) === settings.defaultModel
                            ) && (
                              <option value={settings.defaultModel}>{settings.defaultModel}</option>
                            )}
                          {modelsByProvider.map(([provider, models]) => (
                            <optgroup key={provider} label={providerLabel(provider)}>
                              {models.map((m) => (
                                <option key={modelSelector(m)} value={modelSelector(m)}>
                                  {m.name || m.id}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      }
                    />
                    <div className="grid grid-cols-2 gap-3 p-4">
                      <div>
                        <label className="mb-1 block font-mono text-caption text-[var(--text-muted)]">
                          --smol (fast)
                        </label>
                        <input
                          type="text"
                          list="omp-models"
                          value={settings.smolModel}
                          onChange={(e) => patchSetting("smolModel", e.target.value, true)}
                          placeholder="e.g. haiku, gemini-flash"
                          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-body text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-mono text-caption text-[var(--text-muted)]">
                          --slow (reasoning)
                        </label>
                        <input
                          type="text"
                          list="omp-models"
                          value={settings.slowModel}
                          onChange={(e) => patchSetting("slowModel", e.target.value, true)}
                          placeholder="e.g. opus, o3"
                          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-body text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-mono text-caption text-[var(--text-muted)]">
                          --plan (architecture)
                        </label>
                        <input
                          type="text"
                          list="omp-models"
                          value={settings.planModel}
                          onChange={(e) => patchSetting("planModel", e.target.value, true)}
                          placeholder="e.g. opus, sonnet"
                          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-body text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block font-mono text-caption text-[var(--text-muted)]">
                          --preset
                        </label>
                        <input
                          type="text"
                          value={settings.preset}
                          onChange={(e) => patchSetting("preset", e.target.value, true)}
                          placeholder="saved preset name"
                          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-body text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                        />
                      </div>
                    </div>
                  </SettingCard>
                </div>
              )}

              {/* 5. TOOLS & EXTENSIONS (MCP, Skills & Rules, Workflows) */}
              {section === "tools" && <ToolsExtensionsPanel />}

              {/* 7. UPDATES */}
              {section === "updates" && (
                <>
                  <UpdatesPanel />
                  <SettingCard>
                    <SettingRow
                      title="Check for updates automatically"
                      description="At startup and every six hours. Nothing is installed until you choose Update."
                      control={
                        <ToggleSwitch
                          checked={settings.autoCheckUpdates}
                          onChange={(v) => patchSetting("autoCheckUpdates", v)}
                        />
                      }
                    />
                  </SettingCard>
                </>
              )}

              {/* 6. ENGINE */}
              {section === "harness" && (
                <>
                  <SettingCard
                    title="Engine"
                    description="What runs your sessions. Built on the open-source Oh My Pi (omp); Sangi installs and updates it for you."
                  >
                    <div className="space-y-3 p-4">
                      <div>
                        <label className="mb-1.5 block text-body font-medium text-[var(--text-primary)]">
                          Binary path{" "}
                          <span className="font-normal text-[var(--text-muted)]">
                            (blank = auto-detect)
                          </span>
                        </label>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={settings.ompPath}
                            onChange={(e) => patchSetting("ompPath", e.target.value, true)}
                            placeholder="~/.local/bin/omp or PATH"
                            className="flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-1.5 font-mono text-body text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                          />
                          <button
                            type="button"
                            onClick={() => void handleDetectOmp()}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--bg-canvas)] px-3 py-1.5 text-body font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 ${probing ? "animate-spin" : ""}`} />
                            Verify
                          </button>
                          <button
                            type="button"
                            disabled={installingOmp}
                            onClick={() => void handleInstallOrUpdateOmp()}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-bg)] px-3 py-1.5 text-body font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                          >
                            <Download className="h-3.5 w-3.5" />
                            {installingOmp ? "Installing…" : probe?.found ? "Check for updates" : "Install"}
                          </button>
                        </div>

                        {installMsg && (
                          <div className="mt-2 font-mono text-caption text-[var(--text-secondary)]">
                            {installMsg}
                          </div>
                        )}

                        {probe && (
                          <div className="mt-2 flex items-center gap-1.5 font-mono text-caption">
                            {probe.found ? (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-green)]" />
                                <span className="text-[var(--text-secondary)]">
                                  {cleanVersion(probe.version) ?? "Found"} · {probe.path}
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
                        <label className="mb-1.5 block text-body font-medium text-[var(--text-primary)]">
                          Isolated profile (`--profile`)
                        </label>
                        <input
                          type="text"
                          value={settings.profile}
                          onChange={(e) => patchSetting("profile", e.target.value, true)}
                          placeholder="default (~/.omp/agent)"
                          className="w-full rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-3 py-1.5 font-mono text-body text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                        />
                      </div>
                    </div>
                  </SettingCard>

                  <SettingCard title="Runtime Flags">
                    <SettingRow
                      title="Language Server Protocol (LSP)"
                      description="Code diagnostics and symbol-aware edits."
                      control={
                        <ToggleSwitch
                          checked={!settings.noLsp}
                          onChange={(enabled) => patchSetting("noLsp", !enabled, true)}
                        />
                      }
                    />
                    <SettingRow
                      title="Extensions"
                      description="Load the extensions you installed for the engine. Some of them switch agents off."
                      control={
                        <ToggleSwitch
                          checked={settings.ompExtensions}
                          onChange={(on) => patchSetting("ompExtensions", on, true)}
                        />
                      }
                    />
                    <SettingRow
                      title="Interactive PTY Bash"
                      description="Run shell commands inside a PTY."
                      control={
                        <ToggleSwitch
                          checked={!settings.noPty}
                          onChange={(enabled) => patchSetting("noPty", !enabled, true)}
                        />
                      }
                    />
                    <SettingRow
                      title="Offline auxiliary mode (--offline)"
                      description="Restrict auxiliary services strictly to your active provider."
                      control={
                        <ToggleSwitch
                          checked={settings.offline}
                          onChange={(v) => patchSetting("offline", v, true)}
                        />
                      }
                    />
                  </SettingCard>

                  <SettingCard
                    title="Environment Overrides"
                    description="Optional KEY=VALUE pairs for your sessions."
                  >
                    <div className="space-y-2.5 p-4">
                      <div className="flex items-center justify-between">
                        <span className="text-caption text-[var(--text-muted)]">
                          {envRows.length} variable{envRows.length === 1 ? "" : "s"}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {envRows.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setShowSecrets((v) => !v)}
                              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-caption text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
                            >
                              {showSecrets ? (
                                <EyeOff className="h-3 w-3" />
                              ) : (
                                <Eye className="h-3 w-3" />
                              )}
                              {showSecrets ? "Mask" : "Reveal"}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => syncEnvRows([...envRows, { key: "", value: "" }])}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-default)] px-2.5 py-1 text-caption font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                          >
                            <Plus className="h-3 w-3" />
                            Add
                          </button>
                        </div>
                      </div>

                      {envRows.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-[var(--border-subtle)] py-3.5 text-center text-caption text-[var(--text-muted)]">
                          No overrides — uses your saved sign-ins and shell environment.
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
                                className="w-44 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-caption text-[var(--text-primary)] outline-none"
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
                                className="flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-caption text-[var(--text-primary)] outline-none"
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
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
