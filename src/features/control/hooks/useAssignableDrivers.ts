import { readPages } from "../dispatchQueues";
/**
 * The drivers who can be offered work, with the onboarding records that can rule
 * them out. Shared by the assign dialog and the desktop Command Center, so both
 * read the same list and apply the same rule (src/lib/driverEligibility.ts).
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { OnboardingRecord } from "@/lib/onboardingApi";

export interface DriverOption {
  id: string;
  user_id: string;
  full_name: string;
  display_name: string | null;
  phone: string | null;
  is_active: boolean;
  trade_plate_number: string | null;
  licence_expiry: string | null;
  home_postcode: string | null;
  max_daily_distance: number | null;
}

export function useAssignableDrivers(enabled: boolean) {
  const drivers = useQuery({
    queryKey: ["assign-driver-list"],
    queryFn: async () => {
      const data = await readPages((first, last) => supabase
        .from("driver_profiles")
        .select("id, user_id, full_name, display_name, phone, is_active, trade_plate_number, licence_expiry, home_postcode, max_daily_distance, archived_at", { count: "exact" })
        .eq("is_active", true)
        .is("archived_at", null)
        .order("full_name", { ascending: true })
        .order("id").range(first, last));
      return (data ?? []) as DriverOption[];
    },
    enabled,
    staleTime: 30_000,
  });

  const onboarding = useQuery({
    queryKey: ["assign-driver-onboarding"],
    queryFn: async () => {
      const data = await readPages((first, last) => supabase
        .from("driver_onboarding")
        .select("*", { count: "exact" })
        .in("status", ["draft", "pending_review", "rejected"]).order("id").range(first, last));
      return (data ?? []) as OnboardingRecord[];
    },
    enabled,
    staleTime: 30_000,
  });

  const onboardingMap = useMemo(() => {
    const map = new Map<string, OnboardingRecord>();
    for (const r of onboarding.data ?? []) {
      if (r.linked_user_id) map.set(r.linked_user_id, r);
    }
    return map;
  }, [onboarding.data]);

  return {
    drivers: drivers.data,
    driversLoading: drivers.isLoading,
    driversError: drivers.isError,
    onboardingMap,
    /** True once the records that can rule a driver out have actually loaded. */
    onboardingReady: !!onboarding.data && !onboarding.isError && !drivers.isError,
    onboardingError: onboarding.isError,
    refetch: () => { void drivers.refetch(); void onboarding.refetch(); },
  };
}
