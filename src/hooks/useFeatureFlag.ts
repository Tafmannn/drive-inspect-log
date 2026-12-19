import { useEffect, useState } from "react";
import { isFeatureEnabled, isFeatureEnabledSync, type FeatureFlagKey } from "@/lib/featureFlags";

/**
 * Current value of one owner feature switch. Starts from the in-memory cache
 * (false until flags load) and settles once the cached read completes, so a
 * switched-off feature never flashes on. A failed read stays off.
 */
export function useFeatureFlag(key: FeatureFlagKey): { enabled: boolean; loading: boolean } {
  const [state, setState] = useState(() => ({ enabled: isFeatureEnabledSync(key), loading: true }));
  useEffect(() => {
    let live = true;
    isFeatureEnabled(key)
      .then((enabled) => live && setState({ enabled, loading: false }))
      .catch(() => live && setState({ enabled: false, loading: false }));
    return () => {
      live = false;
    };
  }, [key]);
  return state;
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
