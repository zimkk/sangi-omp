import { useCallback } from "react";
import { isLocal } from "../lib/browser";
import { openExternalUrl, openInBrowser } from "../lib/tauri";
import { linkAddress } from "../lib/terminalLinks";
import { useApp } from "./useAppStore";
import { OWN } from "./useBrowsers";

export interface LinkQuestion {
  url: string;
  /** Where in the window it was clicked. */
  at: { x: number; y: number };
  /** Why it did not open. */
  problem?: string;
}

let ask: (question: LinkQuestion) => void = () => {};
/** For the one menu that asks where a link should open. */
export const onLinkQuestion = (listener: typeof ask) => {
  ask = listener;
  return () => {
    ask = () => {};
  };
};

/**
 * Opens web addresses. A click asks where, unless that was chosen for good. `now` never asks:
 * without a choice, what runs on this computer opens in Sangi's browser and the rest in the user's
 * own. `menu` always asks.
 */
export function useOpenLink() {
  const { activeTabId, browser, settings } = useApp();
  const { supported, setOpen, openPage } = browser;
  const chosen = settings.linkBrowser;

  const openIn = useCallback(
    async (to: string, url: string) => {
      if (to !== OWN) return openInBrowser(to, url);
      setOpen(true);
      await openPage(activeTabId, url);
    },
    [activeTabId, openPage, setOpen]
  );
  const openLink = useCallback(
    (link: string, at: LinkQuestion["at"], how: "click" | "now" | "menu" = "click") => {
      const url = /^https?:\/\//i.test(link) ? linkAddress(link) : null;
      if (!url) return;
      if (how === "menu" || (how === "click" && !chosen)) return ask({ url, at });
      const here = supported === true && (chosen ? chosen === OWN : isLocal(url));
      const done = here
        ? openIn(OWN, url)
        : chosen && chosen !== OWN
          ? openIn(chosen, url)
          : openExternalUrl(url);
      done.catch((err) => ask({ url, at, problem: err instanceof Error ? err.message : String(err) }));
    },
    [chosen, openIn, supported]
  );
  return { openLink, openIn };
}
