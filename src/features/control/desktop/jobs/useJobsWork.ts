/**
 * Everything the desktop Jobs page knows about current work: the job queues,
 * today's plan (times and lateness) and open alerts, joined per job. All three
 * are the same cached reads the Command Center uses.
 */
import { useCallback, useMemo } from "react";
import { useAttentionData } from "@/features/attention/hooks/useAttentionData";
import type { AttentionException, AttentionFiltersState } from "@/features/attention/types/exceptionTypes";
import { useAdminJobQueues, type AdminJobQueues } from "@/hooks/useAdminJobQueues";
import { ukToday } from "@/lib/collectionDate";
import type { JobControlRow } from "../../hooks/useControlJobsData";
import type { PlacedJob } from "../dayPlan";
import { useDayPlan } from "../useDayPlan";
import { describeJob, type JobLine } from "./jobLines";

const NO_FILTERS: AttentionFiltersState = { severity: "all", category: "all", orgId: "all", dateFrom: "", dateTo: "" };

/** Every job in any queue, once. */
function currentRows(q: AdminJobQueues): JobControlRow[] {
  const rows = [...q.unassigned, ...q.inProgress, ...q.review, ...q.missingEvidence, ...q.completed];
  return [...new Map(rows.map((r) => [r.id, r])).values()];
}

function byJob(exceptions: AttentionException[]): Map<string, AttentionException[]> {
  const out = new Map<string, AttentionException[]>();
  for (const e of exceptions) if (e.jobId) out.set(e.jobId, [...(out.get(e.jobId) ?? []), e]);
  return out;
}

export function useJobsWork() {
  const queues = useAdminJobQueues();
  const day = useDayPlan();
  const attention = useAttentionData({ scope: "org", filters: NO_FILTERS });
  const { plan, now } = day;

  const context = useMemo(() => ({
    plan,
    alertsByJob: byJob(attention.data?.exceptions ?? []),
    evidenceIds: new Set((queues.data?.missingEvidence ?? []).map((r) => r.id)),
    today: ukToday(now),
    nowMs: now.getTime(),
  }), [plan, attention.data, queues.data, now]);
  const placedById = useMemo(
    () => new Map<string, PlacedJob>(plan ? [...plan.jobs, ...plan.upcoming].map((j) => [j.id, j]) : []),
    [plan],
  );
  const describe = useCallback(
    (rows: JobControlRow[]): JobLine[] => rows.map((r) => describeJob(r, placedById.get(r.id) ?? null, context)),
    [context, placedById],
  );
  const lines = useMemo(() => (queues.data ? describe(currentRows(queues.data)) : null), [queues.data, describe]);

  return { queues, day, attention, plan, today: context.today, nowMs: context.nowMs, describe, lines };
}
