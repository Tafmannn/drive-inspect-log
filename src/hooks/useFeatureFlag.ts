import { useEffect, useState } from "react";
import { readFeatureSwitch, isFeatureEnabled, isFeatureEnabledSync, type FeatureFlagKey } from "@/lib/featureFlags";

/**
 * Current value of one owner feature switch. Starts from the in-memory cache
 * (false until flags load) and settles once the cached read completes, so a
 * switched-off feature never flashes on. A failed read stays off.
 */
export function useFeatureFlag(key: FeatureFlagKey) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState(() => ({ enabled: key === "DRIVER_PAY_ENABLED" ? false : isFeatureEnabledSync(key), loading: true, unavailable: false }));
  useEffect(() => {
    let live = true;
    (key === "DRIVER_PAY_ENABLED" ? readFeatureSwitch(key) : isFeatureEnabled(key))
      .then((enabled) => live && setState({ enabled, loading: false, unavailable: false }))
      .catch(() => live && setState({ enabled: false, loading: false, unavailable: true }));
    return () => {
      live = false;
    };
  }, [key, attempt]);
  return { ...state, retry: () => {
    setState({ enabled: false, loading: true, unavailable: false });
    setAttempt(n => n + 1);
  } };
}

/** Values of several switches (e.g. those a menu depends on). Missing or failed = off. */
export function useFeatureFlags(keys: readonly FeatureFlagKey[]): Partial<Record<FeatureFlagKey, boolean>> {
  const signature = [...new Set(keys)].sort((a, b) => a.localeCompare(b)).join(",");
  const [flags, setFlags] = useState<Partial<Record<FeatureFlagKey, boolean>>>(() =>
    Object.fromEntries(keys.map((k) => [k, isFeatureEnabledSync(k)])),
  );
  useEffect(() => {
    let live = true;
    const list = (signature ? signature.split(",") : []) as FeatureFlagKey[];
    Promise.all(list.map((k) => isFeatureEnabled(k).catch(() => false)))
      .then((values) => live && setFlags(Object.fromEntries(list.map((k, i) => [k, values[i]]))))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [signature]);
  return flags;
}
