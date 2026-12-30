import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { isMacPlatform } from "./platform";

/** Whether only the key of the app's shortcuts is held: ⌘ on a Mac, where Ctrl edits text, and Ctrl elsewhere. */
export const isMod = (
  e: Pick<KeyboardEvent, "ctrlKey" | "metaKey" | "altKey">,
  mac = isMacPlatform()
) => !e.altKey && (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey);

/**
 * Whether a key belongs to the input method, such as the Enter that picks a Japanese word. WebKit
 * sends that one after the composition has ended, and only its key code still tells.
 */
export const isImeKey = (e: KeyboardEvent | ReactKeyboardEvent) =>
  ("nativeEvent" in e ? e.nativeEvent : e).isComposing || e.keyCode === 229;

/** For fields that hold paths, commands and names a program reads: nothing in them is corrected. */
export const CODE_INPUT = { spellCheck: false, autoCorrect: "off", autoCapitalize: "off" } as const;

/**
 * Keeps a key from the app's own shortcuts. Also from the system: an Esc nobody prevented takes a
 * Mac window out of full screen.
 */
export const takeKey = (e: ReactKeyboardEvent) => {
  e.preventDefault();
  e.stopPropagation();
};

/** Whether a point is on the selected text, or in the gap between two lines of it. */
function onSelection(x: number, y: number): boolean {
  const selection = window.getSelection();
  if (!selection?.toString()) return false;
  const gap = 8;
  return [...selection.getRangeAt(0).getClientRects()].some(
    (r) => x >= r.left - gap && x <= r.right + gap && y >= r.top - gap && y <= r.bottom + gap
  );
}

/** Whether the system's own menu has something for a right click: text to copy, paste or look up. */
export const keepsMenu = (e: MouseEvent, mac = isMacPlatform()) => {
  const at = e.target as Element;
  if (at.closest('input, textarea, [contenteditable="true"], .xterm')) return true;
  // On a Mac these offer to open the link in place of the app, also once the click has selected it
  if (at.closest("a, img")) return !mac;
  // Text selected elsewhere does not count: WebKit then still offers what it does for an empty spot
  return onSelection(e.clientX, e.clientY);
};

/** Alt with ← or →, as in a browser. On a Mac those move through words, so there it is ⌘[ and ⌘]. */
export const travelKey = (
  e: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
  mac = isMacPlatform()
): -1 | 1 | null => {
  if (e.shiftKey) return null;
  if (mac) {
    // By their place too: many keyboards have other letters there
    if (!isMod(e, mac)) return null;
    return e.key === "[" || e.code === "BracketLeft" ? -1 : e.key === "]" || e.code === "BracketRight" ? 1 : null;
  }
  if (!e.altKey || e.ctrlKey || e.metaKey) return null;
  return e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : null;
};

/** How that key is written. */
export const travelLabel = (step: -1 | 1, mac = isMacPlatform()) =>
  mac ? (step < 0 ? "⌘[" : "⌘]") : step < 0 ? "Alt+←" : "Alt+→";
