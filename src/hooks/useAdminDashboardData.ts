/**
 * Admin Dashboard – supplemental data hooks.
 */
import { readPages } from "@/features/control/dispatchQueues";
import { JOB_STATUS, PENDING_STATUSES } from "@/lib/statusConfig";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { getComplianceCounts } from "@/lib/onboardingApi";
import { listAcknowledgedEvidenceJobIds } from "@/lib/evidenceAckApi";

/**
 * Count of completed jobs (last 7 days) missing evidence,
 * excluding any whose missing-evidence blocker an admin has dismissed.
 */
export function useAdminMissingEvidence() {
  return useQuery({
    queryKey: ["admin-missing-evidence-count"],
    queryFn: async () => {
      const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();

      const jobs = await readPages((first, last) => supabase
        .from("jobs")
        .select("id", { count: "exact" })
        .eq("is_hidden", false)
        .in("status", [JOB_STATUS.COMPLETED, ...PENDING_STATUSES])
        .gt("updated_at", weekAgo)
        .or("has_pickup_inspection.eq.false,has_delivery_inspection.eq.false")
        .order("id").range(first, last));
      if (!jobs.length) return 0;
      const dismissed = await listAcknowledgedEvidenceJobIds();
      return jobs.filter(job => !dismissed.has(job.id)).length;
    },
    staleTime: 30_000,
  });
}

/**
 * Onboarding/compliance counts for admin intervention.
 */
export function useAdminComplianceCounts() {
  return useQuery({
    queryKey: ["admin-compliance-counts"],
    queryFn: () => getComplianceCounts(),
    staleTime: 60_000,
  });
}
