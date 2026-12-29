import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/client";

const jobs = z.array(z.object({
  job_id: z.uuid(),
  reference: z.string(),
  stages: z.array(z.enum(["pickup", "delivery"])),
}));

export function EvidenceJobs({ account, observed }: Readonly<{ account: string; observed: string }>) {
  const result = useQuery({
    queryKey: ["health-evidence", account, observed],
    gcTime: 0, retry: 1,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("health_evidence_jobs" as never);
      if (error) throw error;
      return jobs.parse(data);
    },
  });
  if (result.isError || result.isPaused) return <div role="alert">
    Couldn’t load affected jobs.
    <button type="button" className="mx-2 min-h-11 text-primary" onClick={() => void result.refetch()}>Retry</button>
    <Link className="inline-block py-3 text-primary" to="/super-admin/jobs">Review all jobs</Link>
  </div>;
  if (!result.data) return <output>Checking jobs…</output>;
  if (!result.data.length) return <p>No jobs currently match. Refresh System health to update the count.</p>;
  return <ul className="divide-y">
    {result.data.map(job => <li key={job.job_id}>
      <Link to={`/jobs/${job.job_id}?from=/control/super-admin`} className="flex items-center justify-between gap-2 py-3 text-primary">
        <span className="break-all font-semibold">{job.reference}</span>
        <span className="ml-auto text-sm text-muted-foreground">{job.stages.map(stage => stage === "pickup" ? "Collection" : "Delivery").join(" & ")}</span>
        <ChevronRight className="shrink-0" size={16} aria-hidden />
      </Link>
    </li>)}
  </ul>;
}
