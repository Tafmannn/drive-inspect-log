import { retryJobList, jobListRetryDelay, jobListPollMs } from "@/lib/jobListRecovery";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import * as api from "@/lib/api";
import { superAdminOverrideStatus } from "@/lib/jobStatusOverrideApi";
import { getPendingJobCount } from "@/lib/pendingUploads";
import { useEvidenceQueueVersion } from "@/lib/evidenceQueueBus";
import { supabase } from "@/integrations/supabase/client";
import { ACTIVE_STATUSES, JOB_STATUS } from "@/lib/statusConfig";
import { invalidateForEvent } from "@/lib/mutationEvents";
import type { Job, JobWithRelations, InspectionType, Inspection, DamageItem } from "@/lib/types";

// ─── Dashboard ───────────────────────────────────────────────────────

export interface DashboardCounts {
  myJobs: number;
  completedLast14Days: number;
  pendingUploads: number;
}

/**
 * Dashboard counts. When driverProfileId is provided, scopes counts
 * to only that driver's assigned jobs.
 */
export function useDashboardCounts(driverProfileId?: string | null) {
  const evidenceQueueVersion = useEvidenceQueueVersion();
  return useQuery({
    queryKey: ["dashboard-counts", driverProfileId ?? "all", evidenceQueueVersion],
    queryFn: async () => {
      const fourteenDaysAgo = new Date();
      fourteenDaysAgo.setDate(fourteenDaysAgo.getDate() - 14);

      let activeQuery = supabase
        .from("jobs")
        .select("id", { count: "exact", head: true })
        .eq("is_hidden", false)
        .in("status", ACTIVE_STATUSES as string[]);

      // Lifecycle contract: only `status = COMPLETED` counts as completed.
      // pod_ready / delivery_complete are review states, NOT terminal completion.
      // completed_at is metadata; status is the source of truth for business counts.
      let completedQuery = supabase
        .from("jobs")
        .select("id", { count: "exact", head: true })
        .eq("is_hidden", false)
        .eq("status", JOB_STATUS.COMPLETED)
        .gte("completed_at", fourteenDaysAgo.toISOString());

      if (driverProfileId) {
        activeQuery = activeQuery.eq("driver_id", driverProfileId);
        completedQuery = completedQuery.eq("driver_id", driverProfileId);
      }

      const [activeRes, completedRes, pendingUploads] = await Promise.all([
        activeQuery,
        completedQuery,
        getPendingJobCount(),
      ]);

      if (activeRes.error || completedRes.error) throw activeRes.error ?? completedRes.error;
      return {
        myJobs: activeRes.count ?? 0,
        completedLast14Days: completedRes.count ?? 0,
        pendingUploads,
      } satisfies DashboardCounts;
    },
    staleTime: 60_000,
  });
}

/** Refresh rate for job screens left open. Pauses when the app is in the background. */
const LIVE_MS = 60_000;

// ─── Job lists ───────────────────────────────────────────────────────

export function useActiveJobs(driverProfileId?: string | null) {
  return useQuery({
    queryKey: driverProfileId === undefined ? ["jobs", "active"] : ["jobs", "active", "driver", driverProfileId],
    enabled: driverProfileId !== null,
    queryFn: () => {
      // A manual refetch can run even when a query is disabled.
      if (driverProfileId === null) throw new Error("Driver profile unavailable");
      return api.listActiveJobs(driverProfileId);
    },
    retry: retryJobList,
    retryDelay: jobListRetryDelay,
    staleTime: 30_000,
    refetchInterval: jobListPollMs,
  });
}

export function useCompletedJobs() {
  return useQuery({
    queryKey: ["jobs", "completed"],
    queryFn: () => api.listCompletedJobs(),
  });
}

export function usePendingJobs() {
  return useQuery({
    queryKey: ["jobs", "pending"],
    queryFn: () => api.listPendingJobs(),
  });
}

// ─── Single job ──────────────────────────────────────────────────────

/** `live`: keep refreshing while on screen, so office changes show up by themselves. */
export function useJob(jobId: string, { live = false }: { live?: boolean } = {}) {
  return useQuery({
    queryKey: ["job", jobId],
    queryFn: () => api.getJobWithRelations(jobId),
    enabled: !!jobId,
    staleTime: 30_000,
    refetchInterval: live ? LIVE_MS : false,
  });
}

// ─── Mutations ───────────────────────────────────────────────────────

export function useCreateJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof api.createJob>[0]) => api.createJob(input),
    onSuccess: () => invalidateForEvent(qc, "job_status_changed"),
  });
}

export function useUpdateJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ jobId, input, expectedUpdatedAt }: { jobId: string; input: Partial<Job>; expectedUpdatedAt?: string | null }) =>
      api.updateJob(jobId, input, expectedUpdatedAt),
    onSuccess: (_data, vars) => {
      invalidateForEvent(qc, "job_status_changed", [["job", vars.jobId]]);
    },
  });
}

export function useDeleteJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (jobId: string) => api.deleteJob(jobId),
    onSuccess: () => {
      invalidateForEvent(qc, "job_status_changed");
    },
  });
}

export function useAdminChangeStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ jobId, newStatus, notes, expectedUpdatedAt }: { jobId: string; newStatus: string; notes?: string; expectedUpdatedAt?: string }) =>
      api.adminChangeStatus(jobId, newStatus, notes, expectedUpdatedAt),
    onSuccess: (_data, vars) => {
      invalidateForEvent(qc, "job_status_changed", [["job", vars.jobId]]);
    },
  });
}

export function useSuperAdminOverrideStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ jobId, newStatus, reason }: { jobId: string; newStatus: string; reason: string }) =>
      superAdminOverrideStatus(jobId, newStatus, reason),
    onSuccess: (_data, vars) => {
      invalidateForEvent(qc, "job_status_changed", [["job", vars.jobId]]);
    },
  });
}

export function useSubmitInspection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      jobId,
      type,
      inspectionPayload,
      damageItems,
      submissionSessionId,
    }: {
      jobId: string;
      type: InspectionType;
      inspectionPayload: Partial<Inspection>;
      damageItems: Array<Omit<DamageItem, "id" | "inspection_id" | "created_at">>;
      submissionSessionId?: string | null;
    }) => api.submitInspection(jobId, type, inspectionPayload, damageItems, submissionSessionId ?? null),
    onSuccess: (_data, vars) => {
      invalidateForEvent(qc, "inspection_submitted", [["job", vars.jobId]]);
    },
  });
}
