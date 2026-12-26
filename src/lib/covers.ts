import { useEffect, useLayoutEffect, useState, type RefObject } from "react";

/**
 * Pages of the browser are drawn on top of everything the app draws. Menus and dialogs say
 * here where they are, so that a page can make room for them.
 */
const covers = new Set<HTMLElement>();
const watchers = new Set<() => void>();
const changed = () => watchers.forEach((w) => w());

export function useCover(ref: RefObject<HTMLElement | null>, shown = true) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!shown || !el) return;
    covers.add(el);
    const resized = new ResizeObserver(changed);
    resized.observe(el);
    changed();
    return () => {
      resized.disconnect();
      covers.delete(el);
      changed();
    };
  }, [ref, shown]);
}

const overlaps = (a: DOMRect, b: DOMRect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

export function useIsCovered(ref: RefObject<HTMLElement | null>): boolean {
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    const look = () => {
      const mine = ref.current?.getBoundingClientRect();
      setCovered(!!mine && [...covers].some((el) => overlaps(el.getBoundingClientRect(), mine)));
    };
    watchers.add(look);
    window.addEventListener("resize", look);
    look();
    return () => {
      watchers.delete(look);
      window.removeEventListener("resize", look);
    };
  }, [ref]);
  return covered;
}
