import { useMemo } from "react";
import { useAuth } from "@/context/AuthContext";
import { roleSatisfies } from "@/lib/roleModel";
import { useFeatureFlags } from "@/hooks/useFeatureFlag";
import type { FeatureFlagKey } from "@/lib/featureFlags";
import { CONTROL_NAV } from "../config/navigation";
import type { NavGroup } from "../types";

const NAV_FLAGS: FeatureFlagKey[] = [
  ...new Set(CONTROL_NAV.flatMap((g) => g.items.flatMap((i) => (i.featureFlag ? [i.featureFlag] : [])))),
];

/**
 * Returns the navigation groups filtered by the current user's roles and by
 * owner feature switches (an item with `featureFlag` shows only while it is on).
 * Uses role inheritance, so a super admin sees every admin item.
 */
export function useControlNavigation(): NavGroup[] {
  const { user } = useAuth();
  const flags = useFeatureFlags(NAV_FLAGS);

  return useMemo(() => {
    if (!user) return [];

    return CONTROL_NAV.filter((group) => {
      if (!group.requiredRoles || group.requiredRoles.length === 0) return true;
      return group.requiredRoles.some((r) => roleSatisfies(user.roles, r));
    }).map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (item.featureFlag && !flags[item.featureFlag]) return false;
        if (!item.requiredRoles || item.requiredRoles.length === 0) return true;
        return item.requiredRoles.some((r) => roleSatisfies(user.roles, r));
      }),
    }));
  }, [user, flags]);
}
