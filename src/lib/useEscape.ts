import { useEffect, useRef } from "react";
import { isImeKey } from "./input";

/**
 * Closes what a screen has open on Escape, also while one of its fields has the keyboard. Nothing
 * that lies above the screen, nor a terminal or web page beside it, loses the key to it.
 */
export function useEscape(active: boolean, close: () => void) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.repeat || isImeKey(e)) return;
      if (document.querySelector('dialog[open], [aria-modal="true"]')) return;
      if ((e.target as Element | null)?.closest?.('.xterm, section[aria-label="Browser"]')) return;
      e.preventDefault();
      latest.current();
    };
    // After an open menu, which takes the key first, and before the app's own keys on the window
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [active]);
}
