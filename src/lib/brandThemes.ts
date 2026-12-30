import type { AppSettings } from "../types/omp";
import { parseTeam } from "./team";

export const DEFAULT_SETTINGS: AppSettings = {
  ompPath: "",
  noLsp: false,
  noPty: false,
  offline: false,
  profile: "",
  defaultModel: "",
  team: [],
  nestedAgents: false,
  maxAgents: 0,
  maxCost: 0,
  notifications: true,
  autoCheckUpdates: true,
  smolModel: "",
  slowModel: "",
  planModel: "",
  preset: "",
  defaultThinking: "",
  extraEnvText: "",
  browserTools: true,
  browserSites: [],
  signInBrowser: "",
  linkBrowser: "",
  themePreference: "dark",
  brandAccent: "ember",
  watermarkEnabled: false,
  watermarkAnimated: false,
  watermarkIntensity: "balanced",
  chatFontSize: 14.5,
  codeFontSize: 12.5,
  messageDensity: "comfortable",
  defaultPermissionMode: "ask",
  sendWithCmdEnter: false,
  terminalCursorStyle: "bar",
  terminalCursorBlink: true,
  terminalFontSize: 12.5,
  terminalShowBanner: false,
  terminalOptionAsMeta: false,
};

export function mergeAppSettings(raw: Partial<AppSettings> | null | undefined): AppSettings {
  if (!raw || typeof raw !== "object") {
    return { ...DEFAULT_SETTINGS };
  }
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    team: parseTeam(raw.team),
    browserTools: raw.browserTools !== false,
    browserSites: Array.isArray(raw.browserSites)
      ? raw.browserSites.filter((site) => typeof site === "string" && site)
      : [],
    signInBrowser: typeof raw.signInBrowser === "string" ? raw.signInBrowser : "",
    linkBrowser: typeof raw.linkBrowser === "string" ? raw.linkBrowser : "",
    maxAgents:
      typeof raw.maxAgents === "number" && Number.isFinite(raw.maxAgents)
        ? Math.min(32, Math.max(0, Math.round(raw.maxAgents)))
        : 0,
    maxCost:
      typeof raw.maxCost === "number" && Number.isFinite(raw.maxCost) ? Math.max(0, raw.maxCost) : 0,
    chatFontSize:
      typeof raw.chatFontSize === "number" && Number.isFinite(raw.chatFontSize)
        ? Math.min(20, Math.max(11, raw.chatFontSize))
        : DEFAULT_SETTINGS.chatFontSize,
    codeFontSize:
      typeof raw.codeFontSize === "number" && Number.isFinite(raw.codeFontSize)
        ? Math.min(18, Math.max(10, raw.codeFontSize))
        : DEFAULT_SETTINGS.codeFontSize,
    terminalFontSize:
      typeof raw.terminalFontSize === "number" && Number.isFinite(raw.terminalFontSize)
        ? Math.min(18, Math.max(10, raw.terminalFontSize))
        : DEFAULT_SETTINGS.terminalFontSize,
  };
}

/** Curated Sangi Obsidian & Ember terminal palettes */
export const SANGI_TERM_THEME_DARK = {
  background: "#191918",
  foreground: "#f0ece6",
  cursor: "#e86f4a",
  cursorAccent: "#191918",
  selectionBackground: "rgba(232, 111, 74, 0.28)",
  selectionForeground: "#ffffff",
  black: "#18161d",
  brightBlack: "#6d6662",
  red: "#f26d6d",
  brightRed: "#ff8c8c",
  green: "#62d992",
  brightGreen: "#89ebb0",
  yellow: "#f2be5c",
  brightYellow: "#ffd480",
  blue: "#7ab5ff",
  brightBlue: "#a3ccff",
  magenta: "#d69aff",
  brightMagenta: "#e7bfff",
  cyan: "#6ad9d2",
  brightCyan: "#96ede7",
  white: "#e5e0d8",
  brightWhite: "#faf8f5",
} as const;

export const SANGI_TERM_THEME_LIGHT = {
  background: "#e3e0d9",
  foreground: "#1c1917",
  cursor: "#d95b34",
  cursorAccent: "#e3e0d9",
  selectionBackground: "rgba(217, 91, 52, 0.18)",
  selectionForeground: "#1c1917",
  black: "#1c1917",
  brightBlack: "#78716c",
  red: "#c93b3b",
  brightRed: "#dc2626",
  green: "#15803d",
  brightGreen: "#16a34a",
  yellow: "#b45309",
  brightYellow: "#d97706",
  blue: "#1d4ed8",
  brightBlue: "#2563eb",
  magenta: "#7e22ce",
  brightMagenta: "#9333ea",
  cyan: "#0e7490",
  brightCyan: "#0891b2",
  white: "#e7e5e4",
  brightWhite: "#fafaf9",
} as const;
