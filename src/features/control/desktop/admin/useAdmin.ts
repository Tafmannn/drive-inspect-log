/**
 * What the Admin pages load. Each list keeps its own error, so a page can say
 * what is missing instead of showing it as none.
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/context/AuthContext";
import { useUserList } from "@/hooks/useUserManagement";
import { listOnboarding } from "@/lib/onboardingApi";
import { useToday, type Missing } from "../platform/usePlatform";
import { assessPerson, byNeed, type DriverDetails, type PersonLine } from "./people";

/** The most people the server sends at once. */
export const PEOPLE_LIMIT = 500;

/** The same list, under the same key, as the touch onboarding page. */
export const useOnboardingRecords = () =>
  useQuery({ queryKey: ["admin-onboarding", "all"], queryFn: () => listOnboarding(), refetchOnMount: "always" });

/** Kept with the user screens' own lists, so changing a driver refreshes this too. */
const useDriverDetails = () => useQuery({
  queryKey: ["user-management", "driver-details"],
  queryFn: async () => {
    const { data, error } = await supabase.from("driver_profiles")
      .select("user_id, full_name, phone, licence_number, licence_expiry, right_to_work, home_postcode, trade_plate_number, bank_captured").limit(1000);
    if (error) throw error;
    return new Map((data as DriverDetails[]).map((d) => [d.user_id, d] as const));
  },
  refetchOnMount: "always",
});

/** Everyone the signed-in admin can manage, with what each one needs, most urgent first. */
export function usePeopleLines(): { lines: PersonLine[] | null; loading: boolean; failed: boolean; retry: () => unknown; missing: Missing[]; full: boolean; toCheck: number | null } {
  const { today } = useToday();
  const { isSuperAdmin } = useAuth();
  const people = useUserList();
  const drivers = useDriverDetails();
  const onboarding = useOnboardingRecords();
  const lines = useMemo(
    () => people.data?.map((u) => assessPerson(u, { drivers: drivers.data ?? null, onboarding: onboarding.data ?? null, superAdmin: isSuperAdmin }, today)).sort(byNeed) ?? null,
    [people.data, drivers.data, onboarding.data, isSuperAdmin, today],
  );
  const missing: Missing[] = [];
  if (onboarding.isError && !onboarding.data) missing.push({ text: "Onboarding couldn't be loaded, so a driver may be waiting without showing here.", retry: onboarding.refetch });
  if (drivers.isError && !drivers.data) missing.push({ text: "Driver details couldn't be loaded, so what is still blank isn't shown.", retry: drivers.refetch });
  if (people.isError && people.data) missing.push({ text: "Users couldn't be refreshed. This is the last list that loaded.", retry: people.refetch });
  return {
    lines, missing, failed: !people.data && people.isError, retry: people.refetch,
    loading: people.isLoading || drivers.isLoading || onboarding.isLoading,
    full: (people.data?.length ?? 0) >= PEOPLE_LIMIT,
    toCheck: onboarding.data?.filter((r) => r.status === "pending_review").length ?? null,
  };
}
