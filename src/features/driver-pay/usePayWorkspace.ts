import { jobDateIssue } from "@/features/driver-pay/jobDateIssue";
/** What the Driver Pay workspace reads before any section opens, shared by the phone and desktop screens. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { Tab } from "./PayNavigation";
import { payRpc } from "./workspaceApi";

/** The organisations this person may open. A super admin must choose one; an admin only ever has their own. */
export function usePayOrganisations() {
  const { user, isAdmin, isSuperAdmin } = useAuth();
  return useQuery({
    queryKey: ["driver-pay-orgs", user?.id, isSuperAdmin],
    enabled: !!user && (isAdmin || isSuperAdmin),
    queryFn: async () => {
      if (isSuperAdmin) {
        const { data, error } = await supabase.from("organisations").select("id,name").order("name");
        if (error) throw new Error(error.message);
        return data ?? [];
      }
      const { data: profile, error } = await supabase.from("user_profiles").select("org_id").eq("auth_user_id", user!.id).maybeSingle();
      if (error || !profile?.org_id) throw new Error(error?.message ?? "No authorised organisation.");
      const { data, error: orgError } = await supabase.from("organisations").select("id,name").eq("id", profile.org_id).maybeSingle();
      if (orgError) throw new Error(orgError.message);
      return [{ id: profile.org_id, name: data?.name ?? "Your organisation" }];
    },
  });
}

/** Sections that work from the jobs in a range of dates. */
export const isDated = (tab: Tab) => tab === "Overview" || tab === "Earnings";

export function usePayWorkspace(org: string, tab: Tab, from: string, to: string) {
  const client = useQueryClient();
  const refresh = () => { for(const queryKey of [["driver-pay", org],["driver-job-costs"],["control-profitability"]]) void client.invalidateQueries({queryKey}); };
  const drivers = useQuery({ queryKey: ["driver-pay", org, "drivers"], queryFn: () => payRpc("driver_pay_workspace_drivers", { p_org_id: org }) });
  const jobs = useQuery({ queryKey: ["driver-pay", org, "jobs", from, to], enabled: isDated(tab) && !jobDateIssue(from, to), queryFn: () => payRpc("driver_pay_workspace_jobs", { p_org_id: org, p_from: from, p_to: to }) });
  const inbox = useQuery({ queryKey: ["driver-pay", org, "review-inbox"], queryFn: () => payRpc("driver_pay_review_inbox", { p_org_id: org }), refetchInterval: 60000 });
  return { refresh, drivers, jobs, inbox };
}
