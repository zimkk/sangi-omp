import { useCallback } from "react";
import { isLocal } from "../lib/browser";
import { openExternalUrl } from "../lib/tauri";
import { useApp } from "./useAppStore";

/** Opens a web address: what runs on this computer in Sangi's browser, the rest in the user's own. */
export function useOpenLink() {
  const { activeTabId, browser } = useApp();
  const { supported, setOpen, openPage } = browser;
  const opensHere = useCallback((url: string) => supported === true && isLocal(url), [supported]);
  const openLink = useCallback(
    (url: string, outside = false) => {
      if (!/^https?:/i.test(url)) return;
      if (outside || !opensHere(url)) return void openExternalUrl(url).catch(() => {});
      setOpen(true);
      void openPage(activeTabId, url).catch(() => {});
    },
    [activeTabId, openPage, opensHere, setOpen]
  );
  return { openLink, opensHere };
}
