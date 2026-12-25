import React from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { DEFAULT_LAYOUT, ZOOM_LEVELS, type ChatWidth } from "../lib/layout";
import { shortcut } from "../lib/platform";
import { useLayout } from "../store/useLayout";
import { SettingCard, SettingRow } from "./SettingsModal";

const CHAT_WIDTH_OPTIONS: Array<{ id: ChatWidth; label: string }> = [
  { id: "default", label: "Default" },
  { id: "wide", label: "Wide" },
  { id: "full", label: "Full" },
];

const GROUP =
  "inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5";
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
          <div className={GROUP}>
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
              onClick={resetZoom}
              className="w-12 text-center font-mono text-caption text-[var(--text-primary)]"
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
          <div className={GROUP}>
            {CHAT_WIDTH_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={layout.chatWidth === opt.id}
                onClick={() => setChatWidth(opt.id)}
                className={`rounded-md px-2.5 py-1 text-caption transition ${
                  layout.chatWidth === opt.id
                    ? "bg-[var(--bg-surface-active)] font-medium text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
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
