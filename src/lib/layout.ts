export type PanelId = "sidebar" | "inspector" | "terminal" | "browser";
export type ChatWidth = "default" | "wide" | "full";

export interface LayoutState {
  /** Sizes the user chose, in px; what is shown can be smaller in a small window. */
  sidebar: number;
  inspector: number;
  terminal: number;
  browser: number;
  chatWidth: ChatWidth;
  zoom: number;
}

export const DEFAULT_LAYOUT: LayoutState = {
  sidebar: 240,
  inspector: 380,
  terminal: 255,
  browser: 620,
  chatWidth: "default",
  zoom: 1,
};

export const PANEL_MIN: Record<PanelId, number> = { sidebar: 200, inspector: 320, terminal: 120, browser: 320 };
const PANEL_MAX: Record<PanelId, number> = { sidebar: 520, inspector: 1400, terminal: 2000, browser: 3000 };

/** Room always left for the chat. */
const CHAT_MIN_WIDTH = 380;
const CHAT_MIN_HEIGHT = 260;

export const CHAT_WIDTHS: Record<ChatWidth, string> = {
  default: "840px",
  wide: "1040px",
  full: "100%",
};

export const ZOOM_LEVELS = [0.8, 0.9, 1, 1.1, 1.25, 1.5];

const clamp = (value: number, min: number, max: number) =>
  Math.round(Math.max(min, Math.min(max, value)));

export function clampPanel(panel: PanelId, size: number): number {
  return clamp(size, PANEL_MIN[panel], PANEL_MAX[panel]);
}

/** The sizes to show: what the user chose, reduced until the chat keeps its minimum room. */
export function fitPanels(
  layout: LayoutState,
  open: { sidebar: boolean; inspector: boolean; browser?: boolean },
  viewport: { width: number; height: number }
): Record<PanelId, number> {
  const room = viewport.width - CHAT_MIN_WIDTH;
  const inspectorMin = open.inspector ? PANEL_MIN.inspector : 0;
  const browserMin = open.browser ? PANEL_MIN.browser : 0;
  const sidebar = clamp(layout.sidebar, PANEL_MIN.sidebar, Math.min(PANEL_MAX.sidebar, room - inspectorMin - browserMin));
  const beside = room - (open.sidebar ? sidebar : 0);
  const inspector = clamp(
    layout.inspector,
    PANEL_MIN.inspector,
    Math.min(PANEL_MAX.inspector, beside - browserMin)
  );
  const browser = clamp(
    layout.browser,
    PANEL_MIN.browser,
    Math.min(PANEL_MAX.browser, beside - (open.inspector ? inspector : 0))
  );
  const terminal = clamp(
    layout.terminal,
    PANEL_MIN.terminal,
    Math.min(PANEL_MAX.terminal, viewport.height - CHAT_MIN_HEIGHT)
  );
  return { sidebar, inspector, terminal, browser };
}

/** Whether the sidebar fits next to the inspector or the browser without squeezing the chat, if that is shown. */
export const fitsSidebar = (width: number, panel: "inspector" | "browser", chatHidden = false): boolean =>
  width >= PANEL_MIN.sidebar + (chatHidden ? 0 : CHAT_MIN_WIDTH) + PANEL_MIN[panel];

/** Whether the inspector and the browser fit next to each other without squeezing the chat. */
export const fitsBoth = (width: number, sidebar: number): boolean =>
  width - sidebar >= CHAT_MIN_WIDTH + PANEL_MIN.inspector + PANEL_MIN.browser;

export function stepZoom(zoom: number, direction: 1 | -1): number {
  const levels = direction > 0 ? ZOOM_LEVELS : [...ZOOM_LEVELS].reverse();
  return levels.find((l) => (l - zoom) * direction > 0.001) ?? levels[levels.length - 1];
}

/** Reads a saved layout, replacing anything missing or out of range. */
export function parseLayout(raw: string | null): LayoutState {
  let saved: Partial<Record<keyof LayoutState, unknown>> = {};
  try {
    saved = JSON.parse(raw ?? "{}") ?? {};
  } catch {
    // keep the defaults
  }
  const size = (panel: PanelId) =>
    typeof saved[panel] === "number" ? clampPanel(panel, saved[panel]) : DEFAULT_LAYOUT[panel];
  return {
    sidebar: size("sidebar"),
    inspector: size("inspector"),
    terminal: size("terminal"),
    browser: size("browser"),
    chatWidth:
      typeof saved.chatWidth === "string" && Object.hasOwn(CHAT_WIDTHS, saved.chatWidth)
        ? (saved.chatWidth as ChatWidth)
        : DEFAULT_LAYOUT.chatWidth,
    zoom: ZOOM_LEVELS.includes(saved.zoom as number)
      ? (saved.zoom as number)
      : DEFAULT_LAYOUT.zoom,
  };
}
