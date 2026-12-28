import { supabase } from "@/integrations/supabase/client";
import type { Report } from "./eta";

interface Update {
  p_job: string;
  p_version: string;
  p_previous: string | null;
  p_event: string;
  p_eta: string | null;
  p_next: string | null;
  p_transfer: number | null;
  p_undo: boolean;
}

// Narrow RPC types until the next whole-schema generator run.
type Response<T> = PromiseLike<{ data: T | null; error: { message: string } | null }>;
const client = supabase as unknown as {
  rpc(name: "controller_eta_record", args: Update): Response<string>;
  rpc(name: "controller_eta_list", args: { p_jobs: string[] }): Response<Report[]>;
};

export async function readReports(ids: string[]) {
  const reports = new Map<string, Report>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await client.rpc("controller_eta_list", { p_jobs: ids.slice(i, i + 200) });
    if (error || !Array.isArray(data)) throw new Error("Unable to refresh controller ETAs.");
    for (const report of data) reports.set(report.job_id, report);
  }
  return reports;
}

export async function saveReport(update: Update) {
  const { data, error } = await client.rpc("controller_eta_record", update);
  if (error || data !== update.p_event) throw new Error("Save not confirmed. Refresh the board and check the latest ETA.");
}
