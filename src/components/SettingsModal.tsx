import React, { createContext, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Blocks,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Download,
  Eye,
  EyeOff,
  Info,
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
import { ompDetect, ompInstallCli } from "../lib/tauri";
import { parseExtraEnv } from "../lib/format";
import { modelSelector, providerLabel } from "../lib/modelPicker";
import { CODE_INPUT, isImeKey, isMod, takeKey } from "../lib/input";
import { isMacPlatform, shortcut } from "../lib/platform";
import { useCover } from "../lib/covers";
import { SangiVoxelLogo } from "./SangiLogo";
import { AccountsPanel } from "./AccountsPanel";
import { isSigningIn } from "./ProviderSignIn";
import { ProjectSettingsPanel } from "./ProjectSettings";
import { LayoutSettings } from "./LayoutSettings";
import { AboutPanel } from "./AboutPanel";
import { BrowserSettings } from "./BrowserSettings";
import { cleanVersion } from "../lib/updates";
import { BrowserChoice } from "./BrowserChoice";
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

const GROUPS = ["Workspace", "Interface", "AI & Engine", "Sangi"] as const;

interface NavItem {
  id: SettingsSection;
  group: (typeof GROUPS)[number];
  label: string;
  summary: string;
  keywords: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

const NAV_ITEMS: NavItem[] = [
  {
    id: "general",
    group: "Workspace",
    label: "General",
    summary: "Approvals, sending, limits, and the browser",
    keywords: "general permissions ask plan auto bypass composer enter thinking export shortcuts browser sites cookies sign-ins",
    icon: Sliders,
  },
  {
    id: "project",
    group: "Workspace",
    label: "Project",
    summary: "What Sangi knows about the project you are in",
    keywords: "project folder instructions agents.md claude.md memory remember lessons worktree isolation",
    icon: BookOpen,
  },
  {
    id: "appearance",
    group: "Interface",
    label: "Appearance",
    summary: "Theme, color, layout, and text",
    keywords: "theme dark light system accent ember color voxel watermark font size density layout resize zoom scale width sidebar inspector panels reset",
    icon: Palette,
  },
  {
    id: "terminal",
    group: "Interface",
    label: "Terminal",
    summary: "How the built-in shell looks",
    keywords: "terminal shell pty cursor bar block underline blink font banner",
    icon: Terminal,
  },
  {
    id: "accounts",
    group: "AI & Engine",
    label: "Accounts & Models",
    summary: "Providers, keys, local servers, and which models to use",
    keywords: "auto detect scan provider key claude codex google gemini copilot opencode z.ai zai glm groq openrouter deepseek mistral xai grok kimi qwen bedrock azure vertex oauth subscription login ollama lm studio local llm models.yml smol slow plan preset",
    icon: KeyRound,
  },
  {
    id: "tools",
    group: "AI & Engine",
    label: "Tools & Workflows",
    summary: "MCP servers, skills, rules, and workflows",
    keywords: "mcp servers skills skill.md agents.md claude.md instructions rules workflows templates",
    icon: Blocks,
  },
  {
    id: "harness",
    group: "AI & Engine",
    label: "Engine",
    summary: "What runs your sessions, and how it starts",
    keywords: "harness omp oh my pi binary path profile lsp pty offline env environment variables restart",
    icon: Cpu,
  },
  {
    id: "updates",
    group: "Sangi",
    label: "Updates",
    summary: "New versions of Sangi and its engine",
    keywords: "update upgrade version release new latest check omp cli app",
    icon: RefreshCcwDot,
  },
  {
    id: "about",
    group: "Sangi",
    label: "About",
    summary: "What Sangi is, who makes it, and common questions",
    keywords: "about version author creator hassan nazir zimkk github source code license faq questions answers help guide report bug problem free cost",
    icon: Info,
  },
];

const SEND_TITLE = `Require ${shortcut("⌘Enter")} to send`;
const SHORTCUTS_TITLE = "Keyboard shortcuts";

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
  // On a Mac ⌘M minimizes the window
  ...(isMacPlatform() ? [] : [{ keys: [MOD_KEY, "M"], desc: "Accounts & Models" }]),
  { keys: [MOD_KEY, "B"], desc: "Toggle sidebar" },
  { keys: [MOD_KEY, "I"], desc: "Toggle inspector (Git / Plan / Files / Agents)" },
  { keys: [MOD_KEY, "J"], desc: "Toggle terminal" },
  { keys: [MOD_KEY, SHIFT_KEY, "B"], desc: "Toggle browser" },
  { keys: [MOD_KEY, SHIFT_KEY, "O"], desc: "Orchestrations, and back to the chat" },
  { keys: isMacPlatform() ? [MOD_KEY, "["] : ["Alt", "←"], desc: "Back to the screen before" },
  { keys: isMacPlatform() ? [MOD_KEY, "]"] : ["Alt", "→"], desc: "Forward again" },
  { keys: [MOD_KEY, "T"], desc: "New tab" },
  { keys: [MOD_KEY, "+"], desc: "Zoom in" },
  { keys: [MOD_KEY, "-"], desc: "Zoom out" },
  { keys: [MOD_KEY, "0"], desc: "Reset zoom" },
  { keys: [SHIFT_KEY, "Tab"], desc: "Cycle permission mode" },
  { keys: ["Esc"], desc: "Close what is open, or stop the answer" },
];

interface SettingEntry {
  section: SettingsSection;
  /** The `title` of its row or card, which the search scrolls to. */
  title: string;
  words?: string;
  /** Only where the browser pane is supported. */
  browser?: boolean;
}

/** Every single setting the search can go to. */
const SETTINGS: SettingEntry[] = [
  { section: "general", title: "Permission mode", words: "ask plan auto-edits bypass yolo approvals" },
  { section: "general", title: "Alerts", words: "notifications notify background finished" },
  { section: "general", title: SEND_TITLE, words: "newline submit composer prompt" },
  { section: "general", title: "Default reasoning effort", words: "thinking level" },
  { section: "general", title: "Spending limit per session", words: "cost usd budget money" },
  { section: "general", title: "Agents at once", words: "subagents parallel concurrency limit" },
  { section: "general", title: "Agents may start agents", words: "nested subagents" },
  { section: "general", title: "Agents may use the browser", words: "always allowed sites pages", browser: true },
  { section: "accounts", title: "Sign in with", words: "login accounts providers default browser chrome edge firefox safari" },
  { section: "general", title: "Open links with", words: "url web address terminal browser default chrome edge firefox safari" },
  { section: "general", title: "Clear browser data", words: "cookies sign-ins sign out", browser: true },
  { section: "general", title: "Export active session", words: "markdown save conversation" },
  { section: "general", title: "Reset remembered approvals", words: "forget permissions" },
  { section: "general", title: SHORTCUTS_TITLE, words: SHORTCUTS.map((s) => s.desc).join(" ") },
  { section: "project", title: "MCP Integrations", words: "codex claude code agy antigravity generic stdio server sharing permission control bypass" },
  { section: "project", title: "Instructions", words: "agents.md claude.md conventions" },
  { section: "project", title: "Memory", words: "remember lessons" },
  { section: "project", title: "Start sessions in a worktree", words: "git isolation copy" },
  { section: "appearance", title: "Theme", words: "dark light system obsidian alabaster" },
  { section: "appearance", title: "Accent color", words: ACCENTS.map((a) => a.label).join(" ") },
  { section: "appearance", title: "Interface zoom", words: "scale size" },
  { section: "appearance", title: "Chat width", words: "wide full layout" },
  { section: "appearance", title: "Panel sizes", words: "sidebar inspector terminal reset layout resize" },
  { section: "appearance", title: "Chat text size", words: "font typography" },
  { section: "appearance", title: "Conversation density", words: "comfortable compact spacing" },
  { section: "appearance", title: "Show background logo", words: "logo start screen" },
  { section: "appearance", title: "Animate logo", words: "motion voxel" },
  { section: "appearance", title: "Watermark intensity", words: "subtle balanced vivid voxel" },
  { section: "terminal", title: "Cursor style", words: "bar block underline" },
  { section: "terminal", title: "Cursor blink" },
  { section: "terminal", title: "Font size", words: "text" },
  { section: "terminal", title: "Branded shell banner", words: "header" },
  ...(isMacPlatform()
    ? [{ section: "terminal" as const, title: "Option as Meta", words: "alt key" }]
    : []),
  { section: "accounts", title: "Default model", words: "new sessions" },
  { section: "accounts", title: "Role models & presets", words: "smol slow plan fast reasoning preset" },
  { section: "harness", title: "Binary path", words: "omp install verify detect" },
  { section: "harness", title: "Isolated profile", words: "--profile" },
  { section: "harness", title: "Language Server Protocol (LSP)", words: "diagnostics" },
  { section: "harness", title: "Interactive PTY Bash", words: "shell" },
  { section: "harness", title: "Offline auxiliary mode (--offline)" },
  { section: "harness", title: "Environment overrides", words: "env variables key value" },
  { section: "updates", title: "Check for updates automatically", words: "startup" },
];

const ROLE_FIELDS = [
  { key: "smolModel", label: "--smol (fast)", placeholder: "e.g. haiku, gemini-flash", list: "omp-models" },
  { key: "slowModel", label: "--slow (reasoning)", placeholder: "e.g. opus, o3", list: "omp-models" },
  { key: "planModel", label: "--plan (architecture)", placeholder: "e.g. opus, sonnet", list: "omp-models" },
  { key: "preset", label: "--preset", placeholder: "saved preset name", list: undefined },
] as const;

const FIELD =
  "rounded-lg border border-[var(--border-default)] bg-[var(--bg-input)] px-2.5 py-1.5 text-body text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]";
const ICON_BUTTON =
  "flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]";
const FOCUSABLE = "a[href], button, input, select, textarea, [tabindex]";

const isShown = (el: Element | null | undefined) => Boolean(el && el.getClientRects().length > 0);

/** IDs of the title and description of the row a control is in. */
const RowContext = createContext<{ title?: string; description?: string }>({});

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
  const row = useContext(RowContext);
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-labelledby={label ? undefined : row.title}
      aria-describedby={row.description}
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

/** One choice out of a few that fit next to each other. */
export function Segmented<T extends string | number>({
  label,
  options,
  value,
  disabled,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  disabled?: boolean;
  onChange: (id: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex max-w-full flex-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-caption"
    >
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          aria-pressed={value === opt.id}
          disabled={disabled}
          onClick={() => onChange(opt.id)}
          className={`rounded-md px-2.5 py-1 tabular-nums transition-colors disabled:cursor-not-allowed ${
            value === opt.id
              ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          }`}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

/** Settings that belong together, under a heading. */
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
    <section aria-label={title} data-setting={title} className="rounded-xl">
      {(title || description) && (
        <div className="mb-2 px-1">
          {title && (
            <h3 className="text-body font-semibold text-[var(--text-primary)]">{title}</h3>
          )}
          {description && (
            <p className="mt-0.5 text-caption leading-relaxed text-[var(--text-muted)]">
              {description}
            </p>
          )}
        </div>
      )}
      <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
        {children}
      </div>
    </section>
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
  const id = useId();
  const ids = useMemo(
    () => ({ title: `${id}-title`, description: description ? `${id}-text` : undefined }),
    [description, id]
  );
  return (
    // The control goes below the text once they do not fit side by side
    <div
      data-setting={title}
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-4 py-3 transition-opacity ${
        dimmed ? "opacity-45" : ""
      }`}
    >
      <div className="min-w-0 flex-[1_1_200px]">
        <div id={ids.title} className="text-body font-medium text-[var(--text-primary)]">
          {title}
        </div>
        {description && (
          <div
            id={ids.description}
            className="mt-0.5 text-caption leading-relaxed break-words text-[var(--text-muted)]"
          >
            {description}
          </div>
        )}
      </div>
      <div className="max-w-full">
        <RowContext.Provider value={ids}>{control}</RowContext.Provider>
      </div>
    </div>
  );
}

export function SettingsModal() {
  const {
    browser,
    commandPaletteOpen,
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
  const [navSearch, setNavSearch] = useState("");
  /** A narrow window has room for either the list of sections or one section. */
  const [navOpen, setNavOpen] = useState(false);
  /** Where the user asked to go; a new object each time, also for the same place. */
  const [jump, setJump] = useState<{ title?: string } | null>(null);
  const [opener] = useState(() => document.activeElement);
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

  const { checkNow: checkForUpdates } = useUpdates();
  const modelsByProvider = useMemo(() => {
    const byProvider = new Map<string, ModelInfo[]>();
    for (const m of availableModels) {
      byProvider.set(m.provider, [...(byProvider.get(m.provider) ?? []), m]);
    }
    return Array.from(byProvider);
  }, [availableModels]);

  const cover = useRef<HTMLDivElement>(null);
  useCover(cover);
  const dialogRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const pressedOutside = useRef(false);

  useEffect(() => {
    const current = navRef.current?.querySelector<HTMLElement>("[aria-current]");
    (isShown(current) ? current : headingRef.current)?.focus();
    return () => {
      // Unless whatever closed the settings has put the focus elsewhere
      if (
        document.activeElement === document.body &&
        opener instanceof HTMLElement &&
        opener.isConnected
      ) {
        opener.focus();
      }
    };
  }, [opener]);

  useEffect(() => setNavOpen(false), [section]);

  useEffect(() => {
    const pane = paneRef.current;
    if (!jump || !pane) return;
    const target = [...pane.querySelectorAll<HTMLElement>("[data-setting]")].find(
      (el) => el.dataset.setting === jump.title
    );
    if (!target) {
      pane.scrollTop = 0;
      if (!isShown(navRef.current)) headingRef.current?.focus();
      return;
    }
    target.scrollIntoView({
      block: target.offsetHeight < pane.clientHeight / 2 ? "center" : "start",
    });
    target.tabIndex = -1;
    // Its card would cut an outline off
    target.style.outlineOffset = "-2px";
    target.focus({ preventScroll: true });
    target.animate(
      [{ backgroundColor: "var(--brand-soft)" }, { backgroundColor: "transparent" }],
      { duration: 1600, easing: "ease-in" }
    );
  }, [jump]);

  /** Shows the list of sections, which a narrow window hides, and moves the focus into it. */
  const showNav = (to: "search" | "list") => {
    setNavOpen(true);
    requestAnimationFrame(() => {
      if (to === "search") {
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      const current = navRef.current?.querySelector<HTMLElement>("[aria-current]");
      (current ?? searchRef.current)?.focus();
    });
  };
  const showNavRef = useRef(showNav);
  showNavRef.current = showNav;

  // On the document, as the focus is on no element of the dialog once a focused one is gone
  useEffect(() => {
    if (commandPaletteOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const dialog = dialogRef.current;
      const active = document.activeElement;
      if (!dialog || e.defaultPrevented) return;
      // Whoever comes back from the browser may press it, and must not end the sign-in
      if (e.key === "Escape" && isSigningIn()) return e.preventDefault();
      const inside = dialog.contains(active);
      if (!inside && active !== document.body) return;
      if (isMod(e) && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        showNavRef.current("search");
        return;
      }
      if (e.key !== "Tab" || e.ctrlKey || e.altKey || e.metaKey) return;
      const stops = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.tabIndex >= 0 && !el.matches(":disabled") && isShown(el)
      );
      const first = stops[0];
      const last = stops[stops.length - 1];
      const leaving = e.shiftKey ? active === first || active === dialog : active === last;
      if (inside && !leaving) return;
      e.preventDefault();
      (e.shiftKey ? last : first)?.focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [commandPaletteOpen]);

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

  const words = navSearch.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (text: string) => {
    const lower = text.toLowerCase();
    return words.every((w) => lower.includes(w));
  };
  const results = NAV_ITEMS.map((item) => ({
    item,
    hits:
      words.length === 0
        ? []
        : SETTINGS.filter(
            (s) =>
              s.section === item.id &&
              (!s.browser || browser.supported) &&
              matches(`${item.label} ${s.title} ${s.words ?? ""}`)
          ),
  })).filter(
    ({ item, hits }) => hits.length > 0 || matches(`${item.label} ${item.group} ${item.keywords}`)
  );
  const hitCount = results.reduce((sum, r) => sum + r.hits.length, 0);
  /** The one section Tab stops at; the arrow keys reach the others. */
  const tabStop = results.some((r) => r.item.id === section) ? section : results[0]?.item.id;

  const goTo = (id: SettingsSection, title?: string) => {
    setSettingsSection(id);
    setNavOpen(false);
    if (title === SHORTCUTS_TITLE) setShortcutsOpen(true);
    setJump({ title });
  };

  const openFirstResult = () => {
    if (results.length === 0 || words.length === 0) return;
    // A name is what was meant more likely than a word that goes with something
    const named = results.find((r) => matches(r.item.label));
    if (named) return goTo(named.item.id);
    const hits = results.flatMap((r) => r.hits);
    const hit = hits.find((h) => matches(h.title)) ?? hits[0];
    goTo(hit?.section ?? results[0].item.id, hit?.title);
  };

  const onNavKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("button")];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const moves: Record<string, number | undefined> = {
      ArrowDown: Math.min(at + 1, all.length - 1),
      ArrowUp: at - 1,
      Home: 0,
      End: all.length - 1,
    };
    const to = moves[e.key];
    if (to === undefined) return;
    e.preventDefault();
    (to < 0 ? searchRef.current : all[to])?.focus();
  };

  const activeNav = NAV_ITEMS.find((n) => n.id === section) ?? NAV_ITEMS[0];
  const activePermDesc =
    PERMISSION_MODES.find((m) => m.id === settings.defaultPermissionMode)?.desc ?? "";

  const closeButton = (
    <button
      type="button"
      onClick={() => setSettingsOpen(false)}
      aria-label="Close settings"
      title="Close (Esc)"
      className={ICON_BUTTON}
    >
      <X className="h-4 w-4" strokeWidth={1.65} />
    </button>
  );

  return (
    <div
      ref={cover}
      // A text selection that ends out here is no click outside
      onPointerDown={(e) => {
        pressedOutside.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        // Whoever comes back from the browser may click anywhere, and must not end the sign-in
        if (pressedOutside.current && e.target === e.currentTarget && !isSigningIn()) setSettingsOpen(false);
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-2 backdrop-blur-xs md:p-5"
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        tabIndex={-1}
        style={{ boxShadow: "var(--shadow-popover)", outline: "none" }}
        className="flex h-full max-h-[820px] w-full max-w-[960px] overflow-hidden rounded-2xl bg-[var(--bg-surface)]"
      >
        <aside
          className={`${navOpen ? "flex" : "hidden"} w-full shrink-0 flex-col bg-[var(--bg-rail)] p-3 select-none md:flex md:w-[232px] md:border-r md:border-[var(--border-subtle)]`}
        >
          <div className="flex h-8 shrink-0 items-center gap-2 pl-2">
            <SangiVoxelLogo className="h-5 w-5 shrink-0" />
            <span className="flex-1 text-lead font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              Settings
            </span>
            <span className="md:hidden">{closeButton}</span>
          </div>

          <div className="relative my-2 shrink-0">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
              strokeWidth={1.5}
            />
            <input
              ref={searchRef}
              type="text"
              value={navSearch}
              aria-label="Search settings"
              title={`Search settings (${shortcut("⌘F")})`}
              onChange={(e) => setNavSearch(e.target.value)}
              onKeyDown={(e) => {
                if (isImeKey(e)) return;
                if (e.key === "Escape" && navSearch) {
                  // The first Esc clears the search, the next one closes the settings
                  takeKey(e);
                  setNavSearch("");
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  openFirstResult();
                } else if (e.key === "ArrowDown") {
                  e.preventDefault();
                  navRef.current?.querySelector<HTMLElement>("button")?.focus();
                }
              }}
              placeholder="Search settings"
              className="h-8 w-full rounded-lg bg-[var(--bg-surface-hover)] pr-8 pl-8 text-body text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none focus:ring-1 focus:ring-[var(--border-strong)]"
            />
            {navSearch && (
              <button
                type="button"
                aria-label="Clear search"
                title="Clear search"
                onClick={() => {
                  setNavSearch("");
                  searchRef.current?.focus();
                }}
                className="absolute top-1 right-1 flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" strokeWidth={1.65} />
              </button>
            )}
          </div>

          <span role="status" className="sr-only">
            {words.length > 0 && `${results.length} sections and ${hitCount} settings found`}
          </span>
          <nav
            ref={navRef}
            aria-label="Settings sections"
            onKeyDown={onNavKeyDown}
            className="min-h-0 flex-1 space-y-3 overflow-y-auto p-0.5"
          >
            {results.length === 0 && (
              <p className="px-2 py-6 text-center text-caption break-words text-[var(--text-muted)]">
                Nothing matches “{navSearch.trim()}”
              </p>
            )}
            {GROUPS.map((group) => {
              const inGroup = results.filter((r) => r.item.group === group);
              if (inGroup.length === 0) return null;
              return (
                <div key={group} role="group" aria-label={group} className="space-y-0.5">
                  <div className="px-2 py-1 text-micro font-medium text-[var(--text-muted)]">
                    {group}
                  </div>
                  {inGroup.map(({ item, hits }) => {
                    const Icon = item.icon;
                    const active = section === item.id;
                    return (
                      <React.Fragment key={item.id}>
                        <button
                          type="button"
                          aria-current={active ? "page" : undefined}
                          tabIndex={item.id === tabStop ? 0 : -1}
                          onClick={() => goTo(item.id)}
                          className={`flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-body transition-colors ${
                            active
                              ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <Icon className="h-4 w-4 shrink-0" strokeWidth={1.5} />
                          <span className="truncate">{item.label}</span>
                        </button>
                        {hits.map((hit) => (
                          <button
                            key={hit.title}
                            type="button"
                            tabIndex={-1}
                            title={hit.title}
                            onClick={() => goTo(item.id, hit.title)}
                            className="block w-full truncate rounded-lg py-1 pr-2 pl-8 text-left text-caption text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                          >
                            {hit.title}
                          </button>
                        ))}
                      </React.Fragment>
                    );
                  })}
                </div>
              );
            })}
          </nav>

        </aside>

        {/* Right Content Pane */}
        <div
          className={`${navOpen ? "hidden" : "flex"} min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg-canvas)] md:flex`}
        >
          <header className="flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] py-3 pr-3 pl-3 md:pl-6">
            <button
              type="button"
              onClick={() => showNav("list")}
              aria-label="All settings"
              title="All settings"
              className={`${ICON_BUTTON} md:hidden`}
            >
              <ChevronLeft className="h-4 w-4" strokeWidth={1.65} />
            </button>
            <div className="min-w-0 flex-1">
              <h2
                ref={headingRef}
                tabIndex={-1}
                style={{ outline: "none" }}
                className="truncate text-[15px] leading-5 font-semibold tracking-[-0.02em] text-[var(--text-primary)]"
              >
                {activeNav.label}
              </h2>
              <p className="truncate text-caption text-[var(--text-muted)]">{activeNav.summary}</p>
            </div>
            {closeButton}
          </header>

          {/* The key starts each section at its top */}
          <div key={section} ref={paneRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-6">
            <div className="mx-auto max-w-[640px] space-y-7">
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
                        <Segmented
                          label="Permission mode"
                          options={PERMISSION_MODES}
                          value={settings.defaultPermissionMode}
                          onChange={(mode) => {
                            patchSetting("defaultPermissionMode", mode);
                            setPermissionMode(mode);
                          }}
                        />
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
                      title={SEND_TITLE}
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
                          aria-label="Default reasoning effort"
                          value={settings.defaultThinking}
                          onChange={(e) => {
                            const lvl = e.target.value;
                            patchSetting("defaultThinking", lvl, false);
                            if (lvl && connectionStatus === "ready") {
                              void selectThinkingLevel(lvl);
                            }
                          }}
                          className={FIELD}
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

                  <SettingCard title="Links">
                    <BrowserChoice
                      title="Open links with"
                      description={`Links in chats, agents and the terminal. ${shortcut("⌘click")} opens one right away, without asking.`}
                      value={settings.linkBrowser}
                      onChange={(to) => patchSetting("linkBrowser", to)}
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
                  <div
                    data-setting={SHORTCUTS_TITLE}
                    className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]"
                  >
                    <button
                      type="button"
                      aria-expanded={shortcutsOpen}
                      onClick={() => setShortcutsOpen((v) => !v)}
                      className="flex w-full items-center justify-between px-4 py-3 text-left transition hover:bg-[var(--bg-surface-hover)]"
                    >
                      <span className="inline-flex items-center gap-2 text-body font-medium text-[var(--text-primary)]">
                        <Keyboard className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                        {SHORTCUTS_TITLE}
                      </span>
                      <ChevronRight
                        className={`h-3.5 w-3.5 text-[var(--text-muted)] transition-transform ${shortcutsOpen ? "rotate-90" : ""}`}
                      />
                    </button>
                    {shortcutsOpen && (
                      <div className="grid gap-x-6 gap-y-2 border-t border-[var(--border-subtle)] px-4 py-3 sm:grid-cols-2">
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
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3 p-4">
                      {(
                        [
                          {
                            id: "dark",
                            label: "Dark",
                            icon: Moon,
                            bg: "#212120",
                            rail: "#191918",
                            bar: "#454543",
                          },
                          {
                            id: "light",
                            label: "Light",
                            icon: Sun,
                            bg: "#eeece7",
                            rail: "#e3e0d9",
                            bar: "#c6c1b7",
                          },
                          {
                            id: "system",
                            label: "System",
                            icon: Monitor,
                            bg: "linear-gradient(135deg, #212120 50%, #eeece7 50%)",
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
                            aria-pressed={active}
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

                  <SettingCard title="Accent color">
                    <div className="flex flex-wrap items-center gap-2 px-4 py-3.5">
                      {ACCENTS.map((acc) => {
                        const active = settings.brandAccent === acc.id;
                        return (
                          <button
                            key={acc.id}
                            type="button"
                            aria-pressed={active}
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
                  </SettingCard>

                  <LayoutSettings />

                  <SettingCard title="Start screen">
                    <SettingRow
                      title="Show background logo"
                      description="Only on empty chats."
                      control={
                        <ToggleSwitch
                          checked={settings.watermarkEnabled}
                          onChange={(v) => patchSetting("watermarkEnabled", v)}
                        />
                      }
                    />
                    <SettingRow
                      title="Animate logo"
                      description="Allow motion on the start screen."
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
                        <Segmented<WatermarkIntensity>
                          label="Watermark intensity"
                          options={[
                            { id: "subtle", label: "Subtle" },
                            { id: "balanced", label: "Balanced" },
                            { id: "vivid", label: "Vivid" },
                          ]}
                          value={settings.watermarkIntensity}
                          disabled={!settings.watermarkEnabled}
                          onChange={(lvl) => patchSetting("watermarkIntensity", lvl)}
                        />
                      }
                    />
                  </SettingCard>

                  <SettingCard title="Typography">
                    <SettingRow
                      title="Chat text size"
                      control={
                        <Segmented
                          label="Chat text size"
                          options={[13, 14.5, 15.5, 16.5].map((sz) => ({ id: sz, label: `${sz}px` }))}
                          value={settings.chatFontSize}
                          onChange={(sz) => patchSetting("chatFontSize", sz)}
                        />
                      }
                    />
                    <SettingRow
                      title="Conversation density"
                      control={
                        <Segmented<AppSettings["messageDensity"]>
                          label="Conversation density"
                          options={[
                            { id: "comfortable", label: "Comfortable" },
                            { id: "compact", label: "Compact" },
                          ]}
                          value={settings.messageDensity}
                          onChange={(d) => patchSetting("messageDensity", d)}
                        />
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
                      <Segmented<AppSettings["terminalCursorStyle"]>
                        label="Cursor style"
                        options={[
                          { id: "bar", label: "Bar" },
                          { id: "block", label: "Block" },
                          { id: "underline", label: "Underline" },
                        ]}
                        value={settings.terminalCursorStyle}
                        onChange={(style) => patchSetting("terminalCursorStyle", style)}
                      />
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
                      <Segmented
                        label="Terminal font size"
                        options={[11.5, 12.5, 13.5, 14.5].map((sz) => ({ id: sz, label: `${sz}px` }))}
                        value={settings.terminalFontSize}
                        onChange={(sz) => patchSetting("terminalFontSize", sz)}
                      />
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
                  {isMacPlatform() && (
                    <SettingRow
                      title="Option as Meta"
                      description="Sends Option with a key to the shell as Alt, for shortcuts such as Option+B. Option then types no accents or symbols."
                      control={
                        <ToggleSwitch
                          checked={settings.terminalOptionAsMeta}
                          onChange={(v) => patchSetting("terminalOptionAsMeta", v)}
                        />
                      }
                    />
                  )}
                </SettingCard>
              )}

              {/* 4. ACCOUNTS & MODELS */}
              {section === "accounts" && (
                <div className="space-y-7">
                  <AccountsPanel />

                  <SettingCard>
                    <BrowserChoice
                      title="Sign in with"
                      description="Where the sign-in page of a provider opens."
                      value={settings.signInBrowser}
                      onChange={(to) => patchSetting("signInBrowser", to)}
                    />
                  </SettingCard>

                  <SettingCard
                    title="Role models & presets"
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
                      description="The model new sessions start on. Saved sessions keep their own."
                      control={
                        <select
                          aria-label="Default model"
                          value={settings.defaultModel}
                          onChange={(e) => patchSetting("defaultModel", e.target.value)}
                          className={`${FIELD} max-w-[240px]`}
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
                    <div className="grid gap-3 p-4 sm:grid-cols-2">
                      {ROLE_FIELDS.map((field) => (
                        <label key={field.key} className="block min-w-0">
                          <span className="mb-1 block font-mono text-caption text-[var(--text-muted)]">
                            {field.label}
                          </span>
                          <input
                            type="text"
                            {...CODE_INPUT}
                            list={field.list}
                            value={settings[field.key]}
                            onChange={(e) => patchSetting(field.key, e.target.value, true)}
                            placeholder={field.placeholder}
                            className={`${FIELD} w-full font-mono`}
                          />
                        </label>
                      ))}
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

              {section === "about" && <AboutPanel />}

              {/* 6. ENGINE */}
              {section === "harness" && (
                <>
                  <SettingCard
                    title="Engine"
                    description="What runs your sessions. Built on the open-source Oh My Pi (omp); Sangi installs and updates it for you."
                  >
                    <div className="space-y-3 p-4">
                      <div data-setting="Binary path" className="rounded-lg">
                        <label
                          htmlFor="settings-omp-path"
                          className="mb-1.5 block text-body font-medium text-[var(--text-primary)]"
                        >
                          Binary path{" "}
                          <span className="font-normal text-[var(--text-muted)]">
                            (blank = auto-detect)
                          </span>
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <input
                            id="settings-omp-path"
                            type="text"
                            {...CODE_INPUT}
                            value={settings.ompPath}
                            onChange={(e) => patchSetting("ompPath", e.target.value, true)}
                            placeholder="~/.local/bin/omp or PATH"
                            className={`${FIELD} min-w-0 flex-[1_1_200px] font-mono`}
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
                          <div
                            role="status"
                            className="mt-2 font-mono text-caption break-words text-[var(--text-secondary)]"
                          >
                            {installMsg}
                          </div>
                        )}

                        {probe && (
                          <div className="mt-2 flex items-center gap-1.5 font-mono text-caption">
                            {probe.found ? (
                              <>
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[var(--status-green)]" />
                                <span className="min-w-0 break-all text-[var(--text-secondary)]">
                                  {cleanVersion(probe.version) ?? "Found"} · {probe.path}
                                </span>
                              </>
                            ) : (
                              <>
                                <XCircle className="h-3.5 w-3.5 shrink-0 text-[var(--status-red)]" />
                                <span className="min-w-0 break-words text-[var(--status-red)]">
                                  {probe.error}
                                </span>
                              </>
                            )}
                          </div>
                        )}
                      </div>

                      <div data-setting="Isolated profile" className="rounded-lg">
                        <label
                          htmlFor="settings-omp-profile"
                          className="mb-1.5 block text-body font-medium text-[var(--text-primary)]"
                        >
                          Isolated profile <code className="font-normal">--profile</code>
                        </label>
                        <input
                          id="settings-omp-profile"
                          type="text"
                          {...CODE_INPUT}
                          value={settings.profile}
                          onChange={(e) => patchSetting("profile", e.target.value, true)}
                          placeholder="default (~/.omp/agent)"
                          className={`${FIELD} w-full font-mono`}
                        />
                      </div>
                    </div>
                  </SettingCard>

                  <SettingCard title="Runtime flags">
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
                    title="Environment overrides"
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
                                {...CODE_INPUT}
                                value={row.key}
                                onChange={(e) => {
                                  const next = envRows.map((r, i) =>
                                    i === idx ? { ...r, key: e.target.value } : r
                                  );
                                  syncEnvRows(next);
                                }}
                                aria-label={`Name of variable ${idx + 1}`}
                                placeholder="ENV_KEY"
                                className={`${FIELD} w-2/5 min-w-0 font-mono`}
                              />
                              <input
                                type={showSecrets ? "text" : "password"}
                                {...CODE_INPUT}
                                value={row.value}
                                onChange={(e) => {
                                  const next = envRows.map((r, i) =>
                                    i === idx ? { ...r, value: e.target.value } : r
                                  );
                                  syncEnvRows(next);
                                }}
                                aria-label={`Value of ${row.key || `variable ${idx + 1}`}`}
                                placeholder="value"
                                className={`${FIELD} min-w-0 flex-1 font-mono`}
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  syncEnvRows(envRows.filter((_, i) => i !== idx))
                                }
                                aria-label={`Remove ${row.key || `variable ${idx + 1}`}`}
                                title="Remove"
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

          {(needsReconnect || reconnecting) && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5 md:px-6">
              <span role="status" className="text-caption text-[var(--text-secondary)]">
                Some changes apply once the session restarts.
              </span>
              <button
                type="button"
                disabled={reconnecting}
                onClick={() => void handleApplyReconnect()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-bg)] px-3 py-1.5 text-caption font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${reconnecting ? "animate-spin" : ""}`} />
                {reconnecting ? "Restarting…" : "Restart session"}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
