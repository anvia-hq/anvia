import { useCallback, useEffect, useState } from "react";

const storageKey = "anvia-studio-recent-pages";
const maxRecentPages = 6;

/**
 * Navigation-leaf keys (see `navigation-model.ts`) the user opened most recently, newest first.
 * Stored per browser in localStorage; Home is never recorded.
 */
export function readRecentPages(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((key) => typeof key === "string") : [];
  } catch {
    return [];
  }
}

export function pushRecentPage(recent: string[], key: string): string[] {
  return [key, ...recent.filter((entry) => entry !== key)].slice(0, maxRecentPages);
}

/** Best effort: when storage is unavailable (private mode, quota) recents stay in memory. */
function persistRecentPages(keys: string[]): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(keys));
  } catch {
    return;
  }
}

export function useRecentPages(currentKey: string | undefined): string[] {
  const [recent, setRecent] = useState<string[]>(() =>
    typeof window === "undefined" ? [] : readRecentPages(),
  );
  const record = useCallback((key: string) => {
    setRecent((current) => {
      if (current[0] === key) return current;

      const next = pushRecentPage(current, key);
      persistRecentPages(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (currentKey !== undefined && currentKey !== "home") {
      record(currentKey);
    }
  }, [currentKey, record]);

  return recent;
}
