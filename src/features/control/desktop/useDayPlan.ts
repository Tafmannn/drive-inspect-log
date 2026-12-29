import { displayJobNumber } from "@/lib/displayJobNumber";
import { readReports } from "../etaApi";
/**
 * Loads today's work for the desktop Command Center and turns it into a plan.
 * Read-only: jobs, their collection and delivery inspection times, and drivers.
 */
import { readPages } from "../dispatchQueues";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ACTIVE_STATUSES, JOB_STATUS } from "@/lib/statusConfig";
import { ukToday } from "@/lib/collectionDate";
import { checkDriverEligibility } from "@/lib/driverEligibility";
import { isJobStale, resolveDriverName } from "@/features/jobs/selectors";
import { useAssignableDrivers } from "../hooks/useAssignableDrivers";
import { buildDayPlan, type PlanDriver, type PlanJob } from "./dayPlan";

const PLAN_SELECT = "id, external_job_number, vehicle_reg, vehicle_make, vehicle_model, status, driver_id, driver_name, pickup_city, pickup_postcode, delivery_city, delivery_postcode, job_date, pickup_time_from, pickup_time_to, delivery_time_from, delivery_time_to, promise_by_time, route_eta_minutes, route_distance_miles, completed_at, updated_at, current_run_id, driver_profiles(display_name, full_name)";
const DELIVERED: string[] = [JOB_STATUS.DELIVERY_COMPLETE, JOB_STATUS.POD_READY, JOB_STATUS.COMPLETED];

interface PlanRow {
  id: string;
  external_job_number: string | null;
  vehicle_reg: string;
  vehicle_make: string | null;
  vehicle_model: string | null;
  status: string;
  driver_id: string | null;
  driver_name: string | null;
  pickup_city: string;
  pickup_postcode: string;
  delivery_city: string;
  delivery_postcode: string;
  job_date: string | null;
  pickup_time_from: string | null;
  pickup_time_to: string | null;
  delivery_time_from: string | null;
  delivery_time_to: string | null;
  promise_by_time: string | null;
  route_eta_minutes: number | null;
  route_distance_miles: number | null;
  completed_at: string | null;
  updated_at: string;
  current_run_id: string;
  driver_profiles: { display_name: string | null; full_name: string | null } | null;
}

interface InspectionTime {
  job_id: string;
  type: string;
  run_id: string | null;
  inspected_at: string | null;
  created_at: string;
}

async function loadInspectionTimes(rows: PlanRow[]): Promise<InspectionTime[]> {
  const out: InspectionTime[] = [];
  for (let i = 0; i < rows.length; i += 100) {
    const { data, error } = await supabase
      .from("inspections")
      .select("job_id, type, run_id, inspected_at, created_at")
      .in("job_id", rows.slice(i, i + 100).map((r) => r.id))
      .is("archived_at", null);
    if (error) throw error;
    out.push(...((data ?? []) as InspectionTime[]));
  }
  return out;
}

/** When this stage of the job's current run was recorded. An earlier run's time is never used. */
function recordedAt(row: PlanRow, type: string, times: InspectionTime[]): string | null {
  const hit = times.find((t) => t.job_id === row.id && t.type === type && (!t.run_id || t.run_id === row.current_run_id));
  return hit ? hit.inspected_at ?? hit.created_at : null;
}

export function toPlanJob(row: PlanRow, times: InspectionTime[]): PlanJob {
  return {
    id: row.id,
    ref: displayJobNumber(row.external_job_number),
    reg: row.vehicle_reg,
    vehicle: [row.vehicle_make, row.vehicle_model].filter(Boolean).join(" "),
    status: row.status,
    driverId: row.driver_id,
    driverName: resolveDriverName(row),
    pickupCity: row.pickup_city,
    pickupPostcode: row.pickup_postcode,
    deliveryCity: row.delivery_city,
    deliveryPostcode: row.delivery_postcode,
    jobDate: row.job_date,
    collectFrom: row.pickup_time_from,
    collectTo: row.pickup_time_to,
    deliverBy: row.promise_by_time ?? row.delivery_time_to ?? row.delivery_time_from,
    routeMinutes: row.route_eta_minutes,
    routeMiles: row.route_distance_miles,
    collectedAt: recordedAt(row, "pickup", times),
    deliveredAt: recordedAt(row, "delivery", times) ?? row.completed_at,
    updatedAt: row.updated_at,
  };
}

async function loadPlanJobs(today: string): Promise<{ jobs: PlanJob[]; staleIds: string[] }> {
  // Delivered today always means updated since midnight; the hour before covers British Summer Time.
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - 3_600_000).toISOString();
  const jobs = () => supabase.from("jobs").select(PLAN_SELECT, { count: "exact" }).eq("is_hidden", false);
  const [active, delivered] = await Promise.all([
    readPages((first, last) => jobs().in("status", ACTIVE_STATUSES as string[]).order("job_date").order("id").range(first, last)),
    readPages((first, last) => jobs().in("status", DELIVERED).gte("updated_at", since).order("id").range(first, last)),
  ]);
  // A move may have completed between the two reads. Prefer its delivered state.
  const rows = Array.from(new Map([...active, ...delivered].map(row => [row.id, row])).values()) as unknown as PlanRow[];
  const [times, reports] = await Promise.all([
    loadInspectionTimes(rows),
    import.meta.env.VITE_MOBILE_PLANNING === "true" ? readReports(active.map(row => row.id)) : null,
  ]);
  const byJob = new Map<string, InspectionTime[]>();
  for (const time of times) {
    const list = byJob.get(time.job_id) ?? [];
    list.push(time);
    byJob.set(time.job_id, list);
  }
  return { jobs: rows.map((r) => ({ ...toPlanJob(r, byJob.get(r.id) ?? []), report: reports?.get(r.id) })), staleIds: rows.filter((r) => isJobStale(r)).map((r) => r.id) };
}

/** The current time, refreshed often enough for a clock line. */
export function useNow(everyMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), everyMs);
    return () => window.clearInterval(id);
  }, [everyMs]);
  return now;
}

export function useDayPlan(enabled = true) {
  const now = useNow();
  const today = ukToday(now);
  const people = useAssignableDrivers(enabled);
  const { data, isLoading, isError, isFetching, failureCount, dataUpdatedAt, refetch } = useQuery({
    // Under ["jobs"], so every job, driver and POD change in the app refreshes it.
    queryKey: ["jobs", "control", "day-plan", today],
    queryFn: () => loadPlanJobs(today),
    enabled,
    staleTime: 30_000,
    refetchInterval: 60_000,
  });

  const drivers = useMemo<PlanDriver[]>(() => (people.drivers ?? []).map((d) => ({
    id: d.id,
    name: d.display_name || d.full_name,
    phone: d.phone,
    homePostcode: d.home_postcode,
    maxDailyMiles: d.max_daily_distance,
    blockedReason: checkDriverEligibility(d, people.onboardingMap).reason ?? null,
  })), [people.drivers, people.onboardingMap]);

  const plan = useMemo(
    () => (data ? buildDayPlan({ jobs: data.jobs, drivers, today, now }) : null),
    [data, drivers, today, now],
  );
  const staleIds = useMemo(() => new Set(data?.staleIds ?? []), [data]);

  const driversChecked = people.onboardingReady && !!people.drivers;

  return {
    plan, staleIds, now, isLoading, isError, isFetching,
    refetch: () => { people.refetch(); return refetch(); },
    updatedAt: dataUpdatedAt,
    /** It has failed at least once with nothing to show, so other parts of a page should not wait for it. */
    failing: !data && failureCount > 0,
    driversLoading: people.driversLoading,
    driversError: people.driversError && !people.drivers,
    /** Suggestions wait for this: without it a driver who isn't cleared to work could be offered. */
    driversChecked,
    driversFailed: !driversChecked && (people.driversError || people.onboardingError),
  };
}
