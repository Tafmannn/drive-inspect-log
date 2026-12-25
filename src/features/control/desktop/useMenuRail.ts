/**
 * Whether the desktop menu is folded to icons: the person's own choice, or the
 * window width until they make one. Shared, because the Jobs page shows its
 * list of views itself when the folded menu has no room for it.
 */
import { useSyncExternalStore } from "react";

const WIDE_QUERY = "(min-width: 1380px)";
const RAIL_KEY = "axentra-control-menu";
const listeners = new Set<() => void>();
let chosen: boolean | null | undefined; // undefined: not read yet

function savedRail(): boolean | null {
  try {
    const saved = localStorage.getItem(RAIL_KEY);
    return saved ? saved === "rail" : null;
  } catch {
    return null; // private mode: fall back to the window width
  }
}

function isRail(): boolean {
  if (chosen === undefined) chosen = savedRail();
  return chosen ?? !window.matchMedia?.(WIDE_QUERY).matches;
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  const mql = window.matchMedia?.(WIDE_QUERY);
  mql?.addEventListener?.("change", onChange);
  return () => {
    listeners.delete(onChange);
    mql?.removeEventListener?.("change", onChange);
  };
}

function toggle() {
  chosen = !isRail();
  try {
    localStorage.setItem(RAIL_KEY, chosen ? "rail" : "open");
  } catch { /* not remembered in private mode */ }
  listeners.forEach((notify) => notify());
}

export function useMenuRail(): [rail: boolean, toggle: () => void] {
  return [useSyncExternalStore(subscribe, isRail), toggle];
}
