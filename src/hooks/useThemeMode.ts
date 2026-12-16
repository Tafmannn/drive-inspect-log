import { useCallback, useEffect, useState } from "react";
import { useTheme } from "next-themes";

export type ThemeMode = "light" | "dark" | "auto";

const MODE_KEY = "axentra-theme-mode";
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
  return "light";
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
 * The chosen mode is stored separately from next-themes' own "theme" key
 * (which always ends up holding a concrete "light"/"dark" — never
 * "system" — so next-themes' own flash-prevention script keeps working
 * unchanged on reload).
 */
export function useThemeMode() {
  const { setTheme } = useTheme();
  const [mode, setModeState] = useState<ThemeMode>(readStoredMode);

  const applyAuto = useCallback(() => {
    setTheme(systemPrefersDark() || !isDaytime() ? "dark" : "light");
  }, [setTheme]);

  useEffect(() => {
    if (mode === "auto") {
      applyAuto();
      const id = setInterval(applyAuto, RECHECK_INTERVAL_MS);
      let mql: MediaQueryList | undefined;
      try {
        mql = window.matchMedia?.("(prefers-color-scheme: dark)");
        mql?.addEventListener?.("change", applyAuto);
      } catch {
        mql = undefined;
      }
      return () => {
        clearInterval(id);
        mql?.removeEventListener?.("change", applyAuto);
      };
    }
    setTheme(mode);
  }, [mode, applyAuto, setTheme]);

  const setMode = useCallback((next: ThemeMode) => {
    setModeState(next);
    try {
      localStorage.setItem(MODE_KEY, next);
    } catch {
      // Private mode — preference just won't survive a reload.
    }
  }, []);

  return { mode, setMode };
}
