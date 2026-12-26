/** Jobs for the corrections page. Kept with the other job lists, so a correction refreshes them. */
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { isJobStale, isUnassigned, resolveDriverName, STALE_MS } from "@/features/jobs/selectors";
import { ACTIVE_STATUSES } from "@/lib/statusConfig";
import { jobPattern } from "./jobSearch";

export const JOB_LIMIT = 200;
export type JobsShown = "all" | "active" | "no-driver" | "stale";

const COLUMNS = "id, org_id, external_job_number, vehicle_reg, vehicle_make, vehicle_model, status, driver_id, driver_name, pickup_city, delivery_city, job_date, updated_at, driver_profiles(display_name, full_name)";

interface Row {
  id: string; org_id: string; external_job_number: string | null; vehicle_reg: string; vehicle_make: string | null; vehicle_model: string | null;
  status: string; driver_id: string | null; driver_name: string | null; pickup_city: string; delivery_city: string; job_date: string | null; updated_at: string;
  driver_profiles: { display_name: string | null; full_name: string | null } | null;
}
export type CorrectionJob = Omit<Row, "driver_profiles"> & { resolvedDriverName: string | null; noDriver: boolean };

function toJob({ driver_profiles, ...row }: Row): CorrectionJob {
  const resolvedDriverName = resolveDriverName({ driver_name: row.driver_name, driver_profiles });
  return { ...row, resolvedDriverName, noDriver: isUnassigned({ ...row, resolvedDriverName }) };
}

async function findJobs(shown: JobsShown, typed: string): Promise<{ jobs: CorrectionJob[]; full: boolean }> {
  const pattern = jobPattern(typed);
  let query = supabase.from("jobs").select(COLUMNS).eq("is_hidden", false);
  if (shown !== "all") query = query.in("status", ACTIVE_STATUSES);
  if (shown === "no-driver") query = query.is("driver_id", null);
  if (shown === "stale") query = query.lt("updated_at", new Date(Date.now() - STALE_MS).toISOString());
  if (pattern) {
    const { data: drivers, error } = await supabase.from("driver_profiles").select("id").or(`display_name.ilike."${pattern}",full_name.ilike."${pattern}"`).limit(50);
    if (error) throw error;
    const ids = (drivers ?? []).map((d) => d.id);
    query = query.or([`vehicle_reg.ilike."${pattern}"`, `external_job_number.ilike."${pattern}"`, `driver_name.ilike."${pattern}"`, ...(ids.length ? [`driver_id.in.(${ids.join(",")})`] : [])].join(","));
  }
  const { data, error } = await query.order("updated_at", { ascending: false }).limit(JOB_LIMIT);
  if (error) throw error;
  const rows = ((data ?? []) as unknown as Row[]).map(toJob);
  const jobs = shown === "no-driver" ? rows.filter((j) => j.noDriver) : shown === "stale" ? rows.filter(isJobStale) : rows;
  return { jobs, full: rows.length >= JOB_LIMIT };
}

export const useCorrectionJobs = (shown: JobsShown, search: string) => useQuery({
  queryKey: ["jobs", "platform-corrections", shown, search.trim()],
  queryFn: () => findJobs(shown, search),
  placeholderData: keepPreviousData, staleTime: 30_000, refetchOnWindowFocus: true,
});

/** One job a link asked for. Null when it can't be found. */
export const useCorrectionJob = (id: string | undefined) => useQuery({
  queryKey: ["jobs", "platform-corrections", "one", id],
  enabled: !!id,
  queryFn: async () => {
    const { data, error } = await supabase.from("jobs").select(COLUMNS).eq("id", id!).maybeSingle();
    if (error) throw error;
    return data ? toJob(data as unknown as Row) : null;
  },
  staleTime: 30_000,
});
