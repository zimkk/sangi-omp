import React from "react";
import type { AppSettings } from "../types/omp";
import { OWN, useBrowsers } from "../store/useBrowsers";
import { FIELD } from "./ProviderButtons";
import { SettingRow } from "./SettingsModal";

/** A setting for the browser that a kind of page opens in. */
export function BrowserChoice({
  title,
  description,
  value,
  onChange,
}: {
  title: string;
  description: string;
  value: AppSettings["linkBrowser"];
  onChange: (to: string) => void;
}) {
  const { browsers, own } = useBrowsers();
  // One that is gone is asked for again
  const known = value === OWN ? own : browsers?.some((b) => b.id === value);
  return (
    <SettingRow
      title={title}
      description={description}
      control={
        <select
          aria-label={title}
          value={known ? value : ""}
          onChange={(e) => onChange(e.target.value)}
          className={`${FIELD} max-w-[240px]`}
        >
          <option value="">Ask me each time</option>
          {browsers?.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
          {own && <option value={OWN}>Sangi's browser</option>}
        </select>
      }
    />
  );
}
