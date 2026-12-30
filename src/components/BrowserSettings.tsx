import React, { useState } from "react";
import { X } from "lucide-react";
import { shortAddress } from "../lib/browser";
import { takeKey } from "../lib/input";
import { browserClear } from "../lib/tauri";
import { useApp } from "../store/useAppStore";
import type { AppSettings } from "../types/omp";
import { SettingCard, SettingRow, ToggleSwitch } from "./SettingsModal";

/** What agents may do in the browser pane, and what it has stored. */
export function BrowserSettings({
  patchSetting,
}: {
  patchSetting: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}) {
  const { settings } = useApp();
  const [sure, setSure] = useState(false);
  const [note, setNote] = useState("");
  const clear = async () => {
    if (!sure) return setSure(true);
    setSure(false);
    try {
      await browserClear();
      setNote("Cleared. Open pages stay as they are until you reload them.");
    } catch (err) {
      setNote(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <SettingCard title="Browser">
      <SettingRow
        title="Agents may use the browser"
        description="They open, read and try out pages next to the chat. Local pages and files of the project need no OK; for each other site you are asked."
        control={
          <ToggleSwitch
            label="Agents may use the browser"
            checked={settings.browserTools}
            onChange={(on) => patchSetting("browserTools", on)}
          />
        }
      />
      {settings.browserSites.length > 0 && (
        <SettingRow
          title="Always allowed sites"
          description="Agents use these without asking."
          control={
            <div className="flex max-w-[300px] flex-wrap gap-1.5 sm:justify-end">
              {settings.browserSites.map((site) => (
                <span
                  key={site}
                  className="inline-flex items-center gap-1 rounded-md bg-[var(--bg-surface-active)] py-0.5 pr-1 pl-2 text-caption text-[var(--text-primary)]"
                >
                  <span className="min-w-0 break-all">{shortAddress(site)}</span>
                  <button
                    type="button"
                    aria-label={`Ask again for ${site}`}
                    title="Ask again"
                    onClick={() =>
                      patchSetting("browserSites", settings.browserSites.filter((s) => s !== site))
                    }
                    className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3 w-3" strokeWidth={1.7} />
                  </button>
                </span>
              ))}
            </div>
          }
        />
      )}
      <SettingRow
        title="Clear browser data"
        description={note || "Signs you out everywhere in Sangi's browser. Your own browser is not affected."}
        control={
          <button
            type="button"
            // Without it WebKit gives no focus to lose on a click elsewhere
            tabIndex={0}
            onClick={() => void clear()}
            onBlur={() => setSure(false)}
            onKeyDown={(e) => {
              if (e.key !== "Escape" || !sure) return;
              // Takes back the question instead of closing the settings
              takeKey(e);
              setSure(false);
            }}
            className={`rounded-lg border px-3 py-1.5 text-body font-medium hover:bg-[var(--bg-surface-hover)] ${
              sure
                ? "border-[var(--status-red)] text-[var(--status-red)]"
                : "border-[var(--border-default)] text-[var(--text-primary)]"
            }`}
          >
            {sure ? "Clear it all?" : "Clear"}
          </button>
        }
      />
    </SettingCard>
  );
}
