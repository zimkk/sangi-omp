import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CHAT_WIDTHS,
  DEFAULT_LAYOUT,
  PANEL_MIN,
  clampPanel,
  fitPanels,
  fitsBoth,
  fitsSidebar,
  parseLayout,
  stepZoom,
  type ChatWidth,
  type LayoutState,
  type PanelId,
} from "../lib/layout";
import { isMod } from "../lib/input";
import { setWebviewZoom } from "../lib/tauri";
import { useApp } from "./useAppStore";

const STORAGE_LAYOUT = "sangi_omp_layout_v1";

interface LayoutContextValue {
  layout: LayoutState;
  /** The sizes on screen, reduced where the window is too small for the chosen ones. */
  sizes: Record<PanelId, number>;
  resizePanel: (panel: PanelId, size: number) => void;
  resetPanel: (panel: PanelId) => void;
  setChatWidth: (width: ChatWidth) => void;
  zoomBy: (direction: 1 | -1) => void;
  resetZoom: () => void;
  resetLayout: () => void;
}

const LayoutContext = createContext<LayoutContextValue | null>(null);

const readViewport = () => ({ width: window.innerWidth, height: window.innerHeight });

export function LayoutProvider({ children }: { children: React.ReactNode }) {
  const { sidebarOpen, setSidebarOpen, sidebarMadeRoom: madeRoom, inspectorOpen, setInspectorOpen, browser } =
    useApp();
  const { open: browserOpen, setOpen: setBrowserOpen, wide } = browser;
  const [layout, setLayout] = useState(() => parseLayout(localStorage.getItem(STORAGE_LAYOUT)));
  const [viewport, setViewport] = useState(readViewport);

  useEffect(() => {
    const onResize = () => setViewport(readViewport());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // The one opened last stays where they do not all fit
  const cramped = !fitsBoth(viewport.width, sidebarOpen ? PANEL_MIN.sidebar : 0);
  const beside = inspectorOpen ? "inspector" : browserOpen ? "browser" : null;
  const narrow = beside !== null && !fitsSidebar(viewport.width, beside, beside === "browser" && wide);
  const last = useRef({ sidebar: sidebarOpen, inspector: inspectorOpen, browser: browserOpen });
  useEffect(() => {
    const before = last.current;
    last.current = { sidebar: sidebarOpen, inspector: inspectorOpen, browser: browserOpen };
    if (cramped && inspectorOpen && browserOpen) {
      if (before.browser && !before.inspector) setBrowserOpen(false);
      else setInspectorOpen(false);
    } else if (narrow && sidebarOpen) {
      madeRoom.current = before.sidebar;
      if (before.sidebar) {
        setSidebarOpen(false);
      } else {
        setInspectorOpen(false);
        setBrowserOpen(false);
      }
    } else if (!narrow && madeRoom.current) {
      madeRoom.current = false;
      setSidebarOpen(true);
    }
  }, [browserOpen, cramped, inspectorOpen, madeRoom, narrow, setBrowserOpen, setInspectorOpen, setSidebarOpen, sidebarOpen]);

  // Saved once a drag settles, not on every pixel of it
  useEffect(() => {
    const timer = setTimeout(
      () => localStorage.setItem(STORAGE_LAYOUT, JSON.stringify(layout)),
      200
    );
    return () => clearTimeout(timer);
  }, [layout]);

  useEffect(() => {
    document.documentElement.style.setProperty("--chat-width", CHAT_WIDTHS[layout.chatWidth]);
  }, [layout.chatWidth]);

  useEffect(() => {
    document.documentElement.style.setProperty("--ui-zoom", String(layout.zoom));
    void setWebviewZoom(layout.zoom).catch((err) => console.error("Could not zoom", err));
  }, [layout.zoom]);

  const patch = useCallback(
    (next: Partial<LayoutState>) => setLayout((cur) => ({ ...cur, ...next })),
    []
  );
  const zoomBy = useCallback(
    (direction: 1 | -1) =>
      setLayout((cur) => ({ ...cur, zoom: stepZoom(cur.zoom, direction) })),
    []
  );
  const resetZoom = useCallback(() => patch({ zoom: DEFAULT_LAYOUT.zoom }), [patch]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isMod(e)) return;
      if (e.key === "+" || e.key === "=") zoomBy(1);
      else if (e.key === "-") zoomBy(-1);
      else if (e.key === "0") resetZoom();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [resetZoom, zoomBy]);

  const value = useMemo<LayoutContextValue>(
    () => ({
      layout,
      sizes: fitPanels(
        layout,
        { sidebar: sidebarOpen, inspector: inspectorOpen, browser: browserOpen },
        viewport
      ),
      resizePanel: (panel, size) => patch({ [panel]: clampPanel(panel, size) }),
      resetPanel: (panel) => patch({ [panel]: DEFAULT_LAYOUT[panel] }),
      setChatWidth: (chatWidth) => patch({ chatWidth }),
      zoomBy,
      resetZoom,
      resetLayout: () => setLayout(DEFAULT_LAYOUT),
    }),
    [layout, sidebarOpen, inspectorOpen, browserOpen, viewport, patch, zoomBy, resetZoom]
  );

  return <LayoutContext.Provider value={value}>{children}</LayoutContext.Provider>;
}

export function useLayout(): LayoutContextValue {
  const ctx = useContext(LayoutContext);
  if (!ctx) throw new Error("useLayout must be used within LayoutProvider");
  return ctx;
}
