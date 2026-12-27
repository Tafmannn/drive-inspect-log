/**
 * Data hooks for the Jobs Control Page.
 * Reuses existing Supabase queries, extends for filtering.
 *
 * Driver-name resolution and stale/unassigned predicates are delegated to
 * `@/features/jobs/selectors` so the desktop Control surface and the mobile
 * Admin Jobs Queue cannot drift in their definitions of these concepts.
 */
import { MOVING, READY, readPages, ukWindow } from "../dispatchQueues";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ACTIVE_STATUSES, PENDING_STATUSES, TERMINAL_STATUSES } from "@/lib/statusConfig";
import { qk } from "@/lib/queryKeys";
import { resolveDriverName, staleCollectionFilter, staleThresholdIso } from "@/features/jobs/selectors";
import type { Job } from "@/lib/types";
import { matchesJobSearch } from "../pages/jobs/jobsView";

export type JobControlRow = Pick<
  Job,
  | "id" | "external_job_number" | "vehicle_reg" | "vehicle_make" | "vehicle_model"
  | "status" | "driver_name" | "pickup_city" | "pickup_postcode"
  | "delivery_city" | "delivery_postcode" | "job_date" | "updated_at"
  | "priority" | "completed_at" | "client_company" | "client_name"
  | "has_pickup_inspection" | "has_delivery_inspection"
> & Partial<Pick<Job, "vehicle_colour" | "vehicle_year">> & {
  /** FK to driver_profiles if set */
  driver_id: string | null;
  /** Resolved driver display name from FK join or legacy driver_name */
  resolvedDriverName: string | null;
};

export interface JobsFilter {
  search: string;
  status: "ready" | "moving" | "today" | "all" | "active" | "pod_review" | "completed" | "unassigned" | "stale" | "cancelled";
  sort?: "updated" | "date";
}

export function useControlJobs(filter: JobsFilter, enabled = true) {
  return useQuery({
    enabled,
    queryKey: qk.jobs.controlList(filter),
    queryFn: async () => {
      // Select with FK join to driver_profiles for resolved name + inspection flags
      const load = (first: number, last: number) => {
        let query = supabase
          .from("jobs")
          .select(
            "id, external_job_number, vehicle_reg, vehicle_make, vehicle_model, vehicle_colour, vehicle_year, status, driver_id, driver_name, pickup_city, pickup_postcode, delivery_city, delivery_postcode, job_date, updated_at, priority, completed_at, client_company, client_name, has_pickup_inspection, has_delivery_inspection, driver_profiles(display_name, full_name)", { count: "exact" }
          )
          .eq("is_hidden", false);

        // Status filtering
        if (filter.status === "ready" || filter.status === "moving") {
          query = query.in("status", filter.status === "ready" ? READY : MOVING);
        } else if (filter.status === "today") {
          const [start, end] = ukWindow();
          query = query.eq("status", "completed").gte("completed_at", start).lt("completed_at", end);
        } else if (filter.status === "active") {
          query = query.in("status", ACTIVE_STATUSES as string[]);
        } else if (filter.status === "pod_review") {
          query = query.in("status", PENDING_STATUSES as string[]);
        } else if (filter.status === "completed") {
          query = query.in("status", TERMINAL_STATUSES as string[]);
        } else if (filter.status === "unassigned") {
          query = query.in("status", ACTIVE_STATUSES as string[]).is("driver_id", null).is("driver_name", null);
        } else if (filter.status === "cancelled") {
          query = query.eq("status", "cancelled");
        } else if (filter.status === "stale") {
          // Stale = active + not updated within threshold + not just waiting for its collection day. Filter server-side as much as possible.
          query = query.in("status", ACTIVE_STATUSES as string[]).lt("updated_at", staleThresholdIso()).or(staleCollectionFilter());
        }

        // Sort order
        const sortCol = filter.sort === "date" ? "job_date" : "updated_at";
        return query.order(sortCol, { ascending: false }).order("id").range(first, last);
      };
      // Keep the historical list bounded. Dispatch queues must match their totals.
      const data = await (["ready", "moving", "today", "unassigned", "stale"].includes(filter.status)
        ? readPages(load)
        : load(0, 199).then(result => {
            if (result.error) throw result.error;
            return result.data;
          }));

      // Resolve driver display name via shared selector (single source of truth).
      let rows: JobControlRow[] = (data ?? []).map((r) => ({
        ...r,
        status: r.status as JobControlRow["status"],
        driver_profiles: undefined, // strip join artifact
        resolvedDriverName: resolveDriverName(r),
      }));

      // Client-side search — same rule as every other jobs view.
      if (filter.search.trim()) {
        rows = rows.filter((r) => matchesJobSearch(r, filter.search));
      }

      return rows;
    },
    staleTime: 20_000,
  });
}

export function useJobsKpis() {
  return useQuery({
    queryKey: qk.jobs.controlKpis(),
    queryFn: async () => {
      const staleThreshold = staleThresholdIso();
      const [activeRes, podRes, unassignedRes, staleRes, totalRes] = await Promise.all([
        supabase.from("jobs").select("id", { count: "exact", head: true })
          .eq("is_hidden", false).in("status", ACTIVE_STATUSES as string[]),
        supabase.from("jobs").select("id", { count: "exact", head: true })
          .eq("is_hidden", false).in("status", PENDING_STATUSES as string[]),
        supabase.from("jobs").select("id", { count: "exact", head: true })
          .eq("is_hidden", false).in("status", ACTIVE_STATUSES as string[]).is("driver_id", null).is("driver_name", null),
        supabase.from("jobs").select("id", { count: "exact", head: true })
          .eq("is_hidden", false).in("status", ACTIVE_STATUSES as string[]).lt("updated_at", staleThreshold).or(staleCollectionFilter()),
        supabase.from("jobs").select("id", { count: "exact", head: true })
          .eq("is_hidden", false),
      ]);
      return {
        active: activeRes.count ?? 0,
        podReview: podRes.count ?? 0,
        unassigned: unassignedRes.count ?? 0,
        stale: staleRes.count ?? 0,
        total: totalRes.count ?? 0,
      };
    },
    staleTime: 30_000,
  });
}
