/**
 * useDriverGate — resolves the current driver's onboarding status
 * and profile, gating what UI surfaces are accessible.
 *
 * For non-driver roles (ADMIN, SUPERADMIN), returns ungated = full access.
 *
 * A check that fails is not an answer. The last confirmed answer stands until a
 * later check succeeds, so a weak signal can't take an open inspection away. With
 * nothing confirmed yet the driver stays out and is told the check failed.
 */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/context/AuthContext";

export type DriverGateStatus =
  | "loading"
  | "no_profile"       // auth account exists but no driver_profile row
  | "onboarding"       // draft / pending_review
  | "rejected"         // onboarding rejected
  | "active"           // approved + profile exists → full driver UI
  | "unavailable"      // the check failed and nothing has been confirmed yet
  | "ungated";         // non-driver role (admin/superadmin) → no restrictions

export interface DriverGateResult {
  status: DriverGateStatus;
  driverProfileId: string | null;
  onboardingStatus: string | null;
  isDriverOnly: boolean;
  /** Runs the check again. */
  recheck: () => void;
  /** True while a check is running. */
  checking: boolean;
}

/** maybeSingle's code for more than one matching row: an answer, not a failed read. */
const SEVERAL_ROWS = "PGRST116";

function answered<T>({ data, error }: { data: T | null; error: { code?: string; message: string } | null }): T | null {
  if (error && error.code !== SEVERAL_ROWS) throw new Error(error.message);
  return data;
}

export function useDriverGate(): DriverGateResult {
  const { user, isAdmin, isSuperAdmin, authLoading } = useAuth();

  // Admins / super-admins are never gated
  const isDriverOnly = !isAdmin && !isSuperAdmin && (user?.roles.includes("DRIVER") ?? false);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["driver-gate", user?.id],
    queryFn: async () => {
      if (!user?.id) return { profileId: null, onboardingStatus: null };

      // 1. Check driver_profiles for this user
      const profile = answered(await supabase
        .from("driver_profiles")
        .select("id")
        .eq("user_id", user.id)
        .maybeSingle());

      // 2. Check driver_onboarding status (linked by user_id or email)
      let onboardingStatus: string | null = null;
      const onboarding = answered(await supabase
        .from("driver_onboarding")
        .select("status")
        .eq("linked_user_id", user.id)
        .maybeSingle());

      if (onboarding) {
        onboardingStatus = onboarding.status;
      } else if (user.email) {
        // Fallback: match by email if not linked yet
        const byEmail = answered(await supabase
          .from("driver_onboarding")
          .select("status")
          .eq("email", user.email)
          .maybeSingle());
        if (byEmail) onboardingStatus = byEmail.status;
      }

      return {
        profileId: profile?.id ?? null,
        onboardingStatus,
      };
    },
    enabled: !!user?.id && isDriverOnly,
    staleTime: 60_000,
    // The Supabase client already retries a lost connection for about 7 seconds.
    retry: false,
  });
  const check = { recheck: () => void refetch(), checking: isFetching };

  if (authLoading || (isDriverOnly && isLoading)) {
    return { status: "loading", driverProfileId: null, onboardingStatus: null, isDriverOnly, ...check };
  }

  if (!isDriverOnly) {
    return { status: "ungated", driverProfileId: null, onboardingStatus: null, isDriverOnly: false, ...check };
  }

  if (!data) {
    return { status: "unavailable", driverProfileId: null, onboardingStatus: null, isDriverOnly: true, ...check };
  }

  const { profileId, onboardingStatus } = data;

  // No profile and no onboarding record at all
  if (!profileId && !onboardingStatus) {
    return { status: "no_profile", driverProfileId: null, onboardingStatus: null, isDriverOnly: true, ...check };
  }

  // Onboarding exists but not approved
  if (onboardingStatus === "draft" || onboardingStatus === "pending_review") {
    return { status: "onboarding", driverProfileId: profileId, onboardingStatus, isDriverOnly: true, ...check };
  }

  if (onboardingStatus === "rejected") {
    return { status: "rejected", driverProfileId: profileId, onboardingStatus, isDriverOnly: true, ...check };
  }

  // approved or no onboarding record but profile exists → active
  if (profileId) {
    return { status: "active", driverProfileId: profileId, onboardingStatus, isDriverOnly: true, ...check };
  }

  return { status: "no_profile", driverProfileId: null, onboardingStatus, isDriverOnly: true, ...check };
}
