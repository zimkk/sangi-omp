import { useEffect, useState } from "react";
import { browserSupported, isTauriRuntime, listBrowsers, type InstalledBrowser } from "../lib/tauri";

/** Stands for Sangi's own browser among the browsers of this computer. */
export const OWN = "sangi";

/** Where a page can open. `browsers` is null until the computer was asked. */
export function useBrowsers(): { browsers: InstalledBrowser[] | null; own: boolean } {
  const [found, setFound] = useState<{ browsers: InstalledBrowser[] | null; own: boolean }>({ browsers: null, own: false });
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let gone = false;
    void Promise.all([listBrowsers().catch(() => []), browserSupported().catch(() => false)]).then(
      ([browsers, own]) => !gone && setFound({ browsers, own })
    );
    return () => {
      gone = true;
    };
  }, []);
  return found;
}
