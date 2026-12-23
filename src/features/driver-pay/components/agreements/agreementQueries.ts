import { useQuery } from "@tanstack/react-query";
import { payRpc } from "../../workspaceApi";

export const usePayQueryKey = (org: string) => (...rest: string[]) => ["driver-pay", org, ...rest];
export function useAgreementHistory(org: string, driver: string) {
  return useQuery({ queryKey: usePayQueryKey(org)("agreement-history", driver), enabled: !!driver, queryFn: () => payRpc("driver_pay_agreement_history", { p_org_id: org, p_driver_profile_id: driver }) });
}
