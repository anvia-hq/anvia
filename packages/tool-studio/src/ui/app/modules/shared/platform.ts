/** True on macOS and iOS, where shortcuts use ⌘ rather than Ctrl. */
export function isApplePlatform(): boolean {
  if (typeof navigator === "undefined") return false;

  return /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
}

/** Label for a modifier shortcut, e.g. `shortcutLabel("K")` is "⌘K" on Apple platforms, "Ctrl K" elsewhere. */
export function shortcutLabel(key: string): string {
  return isApplePlatform() ? `⌘${key}` : `Ctrl ${key}`;
}
