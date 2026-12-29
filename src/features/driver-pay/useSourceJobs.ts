import { useQuery } from "@tanstack/react-query";
import { payRpc } from "./workspaceApi";

type Source = { kind: string; source_id: string };
const key = (s: Source) => s.kind + ":" + s.source_id;

// Resolve display labels separately so stored snapshots and approval fingerprints stay intact.
export function useSourceJobs(org: string, sources: Source[]) {
  const unique = new Map<string, Source>();
  for (const {kind, source_id} of sources) {
    const source = {kind, source_id};
    unique.set(key(source), source);
  }
  const ids = [...unique.values()];
  const query = useQuery({
    queryKey: ["driver-pay", org, "source-jobs", ids],
    enabled: !!org && ids.length > 0,
    retry: false,
    queryFn: async () => {
      const result = new Map<string, {job_reference: string | null; segment_no: number | null}>();
      for (let i = 0; i < ids.length; i += 200) {
        const rows = await payRpc("driver_pay_source_jobs", {p_org_id: org, p_sources: ids.slice(i, i + 200)});
        for (const row of rows) result.set(key(row), row);
      }
      return result;
    },
  });
  return (source: Source) => query.data?.get(key(source));
}
