/** What the desktop Drivers pages load. Each list keeps its own error, so a page can say what is missing. */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/context/AuthContext";
import type { Tables } from "@/integrations/supabase/types";
import { useDriverPerformance } from "@/hooks/useDriverPerformance";
import { useUserList } from "@/hooks/useUserManagement";
import { fetchLegacyPayTerms } from "@/lib/driverPayLegacyTerms";
import { useControlDrivers } from "../../hooks/useControlDriversData";
import { useOnboardingRecords } from "../admin/useAdmin";
import { useToday, type Missing } from "../platform/usePlatform";
import { driverLines } from "./drivers";

/** The most driver records the list reads at once. */
export const DRIVER_LIMIT = 200;

export function useDrivers() {
  const { today } = useToday();
  const { isSuperAdmin } = useAuth();
  const rows = useControlDrivers("");
  const users = useUserList();
  const onboarding = useOnboardingRecords();
  // Jobs point at the driver's record, not at the account they sign in with.
  const ids = useMemo(() => (rows.data ?? []).map((r) => r.id), [rows.data]);
  const recent = useDriverPerformance(ids);
  const lines = useMemo(
    () => (rows.data ? driverLines({ rows: rows.data, users: users.data ?? null, onboarding: onboarding.data ?? null, superAdmin: isSuperAdmin }, today) : null),
    [rows.data, users.data, onboarding.data, isSuperAdmin, today],
  );
  const missing: Missing[] = [];
  if (users.isError && !users.data) missing.push({ text: "Accounts couldn't be loaded, so a driver who can't sign in may not show here.", retry: users.refetch });
  if (onboarding.isError && !onboarding.data) missing.push({ text: "Onboarding couldn't be loaded, so a driver may be waiting without showing here.", retry: onboarding.refetch });
  if (rows.isError && rows.data) missing.push({ text: "Drivers couldn't be refreshed. This is the last list that loaded.", retry: rows.refetch });
  if ((rows.data?.length ?? 0) >= DRIVER_LIMIT) missing.push({ text: `Only the first ${DRIVER_LIMIT} drivers are listed here.`, retry: rows.refetch });
  return {
    lines, today, missing, recent,
    loading: rows.isLoading || users.isLoading || onboarding.isLoading,
    failed: rows.isError && !rows.data, retry: rows.refetch,
    checked: !!users.data && !!onboarding.data,
  };
}

export type DriverRecord = Tables<"driver_profiles">;

/** One driver's full record. Payout terms are kept apart, and a refused read leaves them unknown. */
export function useDriverRecord(userId: string) {
  return useQuery({
    // With the user screens' own lists, so any change to a driver refreshes this too.
    queryKey: ["user-management", "driver-record", userId],
    queryFn: async () => {
      const { data, error } = await supabase.from("driver_profiles").select("*").eq("user_id", userId).maybeSingle();
      if (error) throw error;
      const terms = data ? await fetchLegacyPayTerms([data.id]).then((m) => m.get(data.id)?.payoutTerms ?? null, () => undefined) : null;
      return { record: data as DriverRecord | null, /** Undefined when they couldn't be read. */ terms };
    },
    refetchOnMount: "always",
  });
}
