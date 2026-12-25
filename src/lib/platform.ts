export function isMacPlatform(
  platform = typeof navigator !== "undefined"
    ? `${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`
    : ""
): boolean {
  return /mac|iphone|ipad/i.test(platform);
}

/**
 * Shortcut labels are written in mac notation ("⌘K", "⌥Enter", "⇧Tab") and shown
 * in the notation of the platform the app runs on ("Ctrl+K", "Alt+Enter", "Shift+Tab").
 */
export function shortcut(label: string, mac = isMacPlatform()): string {
  if (mac) return label;
  return label.replace(/⌘/g, "Ctrl+").replace(/⌥/g, "Alt+").replace(/⇧/g, "Shift+");
}
