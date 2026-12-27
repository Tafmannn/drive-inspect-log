import type { QueryClient } from "@tanstack/react-query";
import { payRpc, type JobCost } from "./workspaceApi";

type JobRef = Pick<JobCost, "id" | "run_id" | "job_date">;

// The write has already succeeded. Never retry a mutation to recover a read.
export async function refreshPlan(client: QueryClient, org: string, job: JobRef, fallback: () => void) {
  const scope = ["driver-pay", org];
  const lists = [...scope, "jobs"];
  try {
    const saved = await payRpc("driver_pay_workspace_job", {
      p_org_id: org, p_job_id: job.id, p_run_id: job.run_id,
    });
    if (!saved || saved.id !== job.id || saved.run_id !== job.run_id || saved.job_date !== job.job_date) {
      fallback();
      return;
    }
    const current = client.getQueryCache().findAll({queryKey: lists, type: "active"});
    if (!current.length || current.some(query => query.state.fetchStatus !== "idle" || query.state.status !== "success")) {
      fallback();
      return;
    }
    client.setQueriesData<JobCost[]>({queryKey: lists, type: "active"}, rows => replaceJob(rows, saved));
    // Other ranges will be reloaded when opened. Retain the normal invalidation
    // of review queues and dependent finance totals.
    await Promise.all([
      client.invalidateQueries({queryKey: lists, type: "inactive", refetchType: "none"}),
      client.invalidateQueries({queryKey: scope, predicate: q => q.queryKey[2] !== "jobs"}),
      client.invalidateQueries({queryKey: ["driver-job-costs", job.id]}),
      client.invalidateQueries({queryKey: ["control-profitability"]}),
    ]);
  } catch {
    fallback();
  }
}

function replaceJob(rows: JobCost[] | undefined, saved: JobCost) {
  return rows?.map(row => row.id === saved.id && row.run_id === saved.run_id ? saved : row);
}
