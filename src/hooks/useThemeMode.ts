import { useCallback, useEffect, useState } from "react";
import { useTheme } from "next-themes";

/** "system" = never chosen: follow the phone. Not offered as a button. */
export type ThemeMode = "light" | "dark" | "auto" | "system";

const MODE_KEY = "axentra-theme-mode";
const MODE_EVENT = "axentra-theme-mode-change";
// Simple local-clock day window. No geolocation/sunrise-sunset lookup (that
// would need a location permission prompt for a cosmetic feature) — this
// fixed window covers normal daytime hours well enough for a driver app.
const DAY_START_HOUR = 7; // 07:00
const DAY_END_HOUR = 19; // 19:00
const RECHECK_INTERVAL_MS = 5 * 60 * 1000;

function isDaytime(date: Date = new Date()): boolean {
  const h = date.getHours();
  return h >= DAY_START_HOUR && h < DAY_END_HOUR;
}

// True when the phone/OS itself is in dark mode. Guarded: older WebViews and
// test environments may not implement matchMedia.
function systemPrefersDark(): boolean {
  try {
    return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}

function readStoredMode(): ThemeMode {
  try {
    const raw = localStorage.getItem(MODE_KEY);
    if (raw === "light" || raw === "dark" || raw === "auto") return raw;
  } catch {
    // Private mode / storage disabled — fall through to the default.
  }
  return "system";
}

/**
 * Tell the browser this page is already the right colour. "only" is what stops
 * Samsung Internet and Chrome recolouring it with their own dark filter.
 * index.html sets the same value before first paint.
 */
function declareColorScheme(dark: boolean) {
  document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", dark ? "only dark" : "only light");
}

/**
 * User-facing appearance preference (Light / Dark / Auto), layered on top of
 * next-themes.
 *
 * "Auto" is dark whenever the phone/OS is in dark mode, and otherwise follows
 * the LOCAL CLOCK: light during the day, dark in the evening/night. It is
 * re-checked every few minutes and whenever the OS setting changes, so it
 * switches live without a reload. Following the OS matters on Android: a
 * phone in dark mode otherwise force-darkens the light theme into flat grey
 * (pale tiles, white-on-grey buttons) instead of showing our own dark theme.
 *
 * Until the user picks one, the app follows the phone's own light/dark setting.
 * <ThemeSync /> runs this for the whole app; the Profile switch shares it.
 *
 * The chosen mode is stored separately from next-themes' own "theme" key
 * (which always ends up holding a concrete "light"/"dark" — never
 * "system" — so next-themes' own flash-prevention script keeps working
 * unchanged on reload).
 */
export function useThemeMode() {
  const { setTheme } = useTheme();
  const [mode, setModeState] = useState<ThemeMode>(readStoredMode);

  const apply = useCallback(() => {
    const dark = mode === "dark"
      || (mode !== "light" && systemPrefersDark())
      || (mode === "auto" && !isDaytime());
    setTheme(dark ? "dark" : "light");
    declareColorScheme(dark);
  }, [mode, setTheme]);

  // Keep every user of this hook on the same choice.
  useEffect(() => {
    const onChange = (e: Event) => setModeState((e as CustomEvent<ThemeMode>).detail);
    window.addEventListener(MODE_EVENT, onChange);
    return () => window.removeEventListener(MODE_EVENT, onChange);
  }, []);

  useEffect(() => {
    apply();
    if (mode === "light" || mode === "dark") return;
    const id = mode === "auto" ? setInterval(apply, RECHECK_INTERVAL_MS) : undefined;
    let mql: MediaQueryList | undefined;
    try {
      mql = window.matchMedia?.("(prefers-color-scheme: dark)");
      mql?.addEventListener?.("change", apply);
    } catch {
      mql = undefined;
    }
    return () => {
      clearInterval(id);
      mql?.removeEventListener?.("change", apply);
    };
  }, [mode, apply]);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    window.dispatchEvent(new CustomEvent(MODE_EVENT, { detail: next }));
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // Private mode — preference just won't survive a reload.
    }
  }, []);

  return { mode, setMode };
}

/** Applies the appearance choice on every screen, not just Profile. */
export function ThemeSync() {
  useThemeMode();
  return null;
}
