import { useCallback, useState, useSyncExternalStore } from "react";

const kept = new Map<string, unknown>();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** For another screen, there or not. `undefined` forgets it. */
export function setKept(key: string, value: unknown) {
  if (value === undefined) kept.delete(key);
  else kept.set(key, value);
  listeners.forEach((listener) => listener());
}

export const getKept = <T,>(key: string) => kept.get(key) as T | undefined;

/**
 * State that is still there when its screen comes back, until the app closes: what was typed,
 * chosen or scrolled to is not lost by a look at something else.
 */
export function useKept<T>(key: string, initial: T): [T, (next: T | ((cur: T) => T)) => void] {
  // Counts once, as in useState
  const [first] = useState(() => initial);
  const value = useSyncExternalStore(subscribe, () => (kept.has(key) ? (kept.get(key) as T) : first));
  const set = useCallback(
    (next: T | ((cur: T) => T)) => {
      const cur = kept.has(key) ? (kept.get(key) as T) : first;
      setKept(key, typeof next === "function" ? (next as (cur: T) => T)(cur) : next);
    },
    [first, key]
  );
  return [value, set];
}
