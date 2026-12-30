import type { AppSettings, ProviderScan, ProviderSetup } from "../types/omp";
import { parseExtraEnv } from "./format";
import { scanProviders } from "./tauri";

/** How long a scan holds for a screen that opens. */
const HOLDS_MS = 30_000;

let last: { key: string; at: number; found: Promise<ProviderScan> } | null = null;

export const providerSetup = (settings: AppSettings, cwd?: string): ProviderSetup => ({
  ompPath: settings.ompPath || null,
  profile: settings.profile || null,
  extraEnv: parseExtraEnv(settings.extraEnvText),
  cwd: cwd || null,
});

/** The start screen and the settings share one scan. `again` looks anew, `thorough` also asks
 * every provider which models it has now. */
export function scan(setup: ProviderSetup, how: "recent" | "again" | "thorough" = "recent") {
  const key = JSON.stringify(setup);
  if (how === "recent" && last?.key === key && Date.now() - last.at < HOLDS_MS) return last.found;
  const found = scanProviders(setup, how === "thorough");
  const entry = { key, at: Date.now(), found };
  last = entry;
  const forget = () => {
    if (last === entry) last = null;
  };
  found.then((result) => result.error && forget(), forget);
  return found;
}
