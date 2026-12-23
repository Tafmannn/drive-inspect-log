import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { RealJob } from "../../agreementModel";
import { payRpc } from "../../workspaceApi";

export const usePayQueryKey = (org: string) => (...rest: string[]) => ["driver-pay", org, ...rest];
export function useAgreementHistory(org: string, driver: string) {
  return useQuery({ queryKey: usePayQueryKey(org)("agreement-history", driver), enabled: !!driver, queryFn: () => payRpc("driver_pay_agreement_history", { p_org_id: org, p_driver_profile_id: driver }) });
}
/** The organisation's latest jobs with a measured route, for pricing against a rate. Read only. */
export function useRealJobs(org: string, enabled: boolean) {
  return useQuery({ queryKey: usePayQueryKey(org)("agreement-real-jobs"), enabled, queryFn: async (): Promise<RealJob[]> => {
    const { data, error } = await supabase.from("jobs").select("id,pickup_city,delivery_city,route_distance_miles").eq("org_id", org).eq("is_hidden", false).not("status", "in", "(draft,cancelled)").gt("route_distance_miles", 0).order("created_at", { ascending: false }).limit(50);
    if (error) throw new Error(error.message);
    return (data ?? []).map(j => ({ id: j.id, from: j.pickup_city, to: j.delivery_city, miles: String(Math.round(Number(j.route_distance_miles) * 10) / 10) }));
  } });
}
