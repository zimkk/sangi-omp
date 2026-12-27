import React from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { DEFAULT_LAYOUT, ZOOM_LEVELS, type ChatWidth } from "../lib/layout";
import { shortcut } from "../lib/platform";
import { useLayout } from "../store/useLayout";
import { Segmented, SettingCard, SettingRow } from "./SettingsModal";

const CHAT_WIDTH_OPTIONS: Array<{ id: ChatWidth; label: string }> = [
  { id: "default", label: "Default" },
  { id: "wide", label: "Wide" },
  { id: "full", label: "Full" },
];

const STEP =
  "flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] disabled:opacity-35";

export function LayoutSettings() {
  const { layout, setChatWidth, zoomBy, resetZoom, resetLayout } = useLayout();
  const isDefault = (Object.keys(DEFAULT_LAYOUT) as Array<keyof typeof DEFAULT_LAYOUT>).every(
    (key) => layout[key] === DEFAULT_LAYOUT[key]
  );

  return (
    <SettingCard title="Layout">
      <SettingRow
        title="Interface zoom"
        description={`Scales everything. Hold ${shortcut("⌘").replace("+", "")} and press + or − anywhere, or 0 to reset.`}
        control={
          <div
            role="group"
            aria-label="Interface zoom"
            className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5"
          >
            <button
              type="button"
              aria-label="Zoom out"
              disabled={layout.zoom <= ZOOM_LEVELS[0]}
              onClick={() => zoomBy(-1)}
              className={STEP}
            >
              <Minus className="h-3 w-3" />
            </button>
            <button
              type="button"
              title="Reset zoom"
              aria-label={`Reset zoom, now ${Math.round(layout.zoom * 100)}%`}
              onClick={resetZoom}
              className="h-6 w-12 rounded-md text-center font-mono text-caption text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)]"
            >
              {Math.round(layout.zoom * 100)}%
            </button>
            <button
              type="button"
              aria-label="Zoom in"
              disabled={layout.zoom >= ZOOM_LEVELS[ZOOM_LEVELS.length - 1]}
              onClick={() => zoomBy(1)}
              className={STEP}
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>
        }
      />
      <SettingRow
        title="Chat width"
        description="How wide messages and the composer can get."
        control={
          <Segmented
            label="Chat width"
            options={CHAT_WIDTH_OPTIONS}
            value={layout.chatWidth}
            onChange={setChatWidth}
          />
        }
      />
      <SettingRow
        title="Panel sizes"
        description="Drag the edge of the sidebar, inspector, or terminal. Double-click an edge to reset it."
        control={
          <button
            type="button"
            disabled={isDefault}
            onClick={resetLayout}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-default)] px-3 py-1.5 text-body font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-surface-hover)] disabled:opacity-40"
          >
            <RotateCcw className="h-3 w-3" />
            Reset layout
          </button>
        }
      />
    </SettingCard>
  );
}
