/**
 * The jobs with no client, grouped by what each job recorded, and the ways to
 * link them. Shared by the phone and desktop screens, so both suggest the same
 * client and link through the same admin-only function.
 */
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { groupUnlinkedJobs, type MatchClient, type UnlinkedGroup } from "../lib/jobClientMatch";

export interface UnlinkedJob {
  id: string;
  external_job_number: string | null;
  vehicle_reg: string | null;
  vehicle_make: string | null;
  vehicle_model: string | null;
  client_company: string | null;
  client_name: string | null;
  client_email: string | null;
  status: string | null;
  created_at: string;
  pickup_city: string | null;
  delivery_city: string | null;
}

export type LinkClientRow = MatchClient & { name: string | null; company: string | null };

export const LINK_JOBS_KEY = ["link-jobs"] as const;

async function linkJobs(jobIds: string[], clientId: string): Promise<number> {
  const { data, error } = await (supabase as unknown as {
    rpc: (f: string, a: Record<string, unknown>) => Promise<{ data: number | null; error: { message: string } | null }>;
  }).rpc("link_jobs_to_client", { p_job_ids: jobIds, p_client_id: clientId });
  if (error) throw new Error(error.message);
  return data ?? 0;
}

export function clientLabel(c: Pick<LinkClientRow, "name" | "company">): string {
  const company = c.company?.trim();
  const name = c.name?.trim();
  if (company && name && company.toLowerCase() !== name.toLowerCase()) return `${company} — ${name}`;
  return company || name || "Unnamed client";
}

export function useLinkJobs() {
  const qc = useQueryClient();

  const jobsQ = useQuery({
    queryKey: [...LINK_JOBS_KEY, "unlinked"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("jobs")
        .select(
          "id, external_job_number, vehicle_reg, vehicle_make, vehicle_model, client_company, client_name, client_email, status, created_at, pickup_city, delivery_city",
        )
        .is("client_id", null)
        .eq("is_hidden", false)
        .order("created_at", { ascending: false })
        .limit(2000);
      if (error) throw error;
      return (data ?? []) as UnlinkedJob[];
    },
  });

  const totalQ = useQuery({
    queryKey: [...LINK_JOBS_KEY, "total"],
    queryFn: async () => {
      const { count, error } = await supabase
        .from("jobs")
        .select("id", { count: "exact", head: true })
        .eq("is_hidden", false);
      if (error) throw error;
      return count ?? 0;
    },
  });

  const clientsQ = useQuery({
    queryKey: [...LINK_JOBS_KEY, "clients"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("clients")
        .select("id, name, company, email, billing_email, contact_name, contact_email, is_active")
        .order("company", { ascending: true });
      if (error) throw error;
      return (data ?? []) as LinkClientRow[];
    },
  });

  const clients = useMemo(() => clientsQ.data ?? [], [clientsQ.data]);
  const clientsById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const groups = useMemo(() => groupUnlinkedJobs(jobsQ.data ?? [], clients), [jobsQ.data, clients]);

  // Per-group choices. Absent entries fall back to the defaults below.
  const [chosenClient, setChosenClient] = useState<Record<string, string>>({});
  const [chosenJobs, setChosenJobs] = useState<Record<string, string[]>>({});

  const clientFor = (g: UnlinkedGroup<UnlinkedJob>) => chosenClient[g.key] ?? g.suggestion?.clientId ?? "";
  // Groups with recorded details default to all jobs ticked; the
  // "no client recorded" group defaults to none, since those jobs are
  // unrelated to each other.
  const jobsFor = (g: UnlinkedGroup<UnlinkedJob>) => chosenJobs[g.key] ?? (g.key ? g.jobs.map((j) => j.id) : []);

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: LINK_JOBS_KEY });
    void qc.invalidateQueries({ queryKey: ["jobs"] });
    void qc.invalidateQueries({ queryKey: ["portal-access"] });
  };

  const link = useMutation({
    mutationFn: ({ jobIds, clientId }: { jobIds: string[]; clientId: string; groupKey: string }) =>
      linkJobs(jobIds, clientId),
    onSuccess: (count, { jobIds, clientId, groupKey }) => {
      const c = clientsById.get(clientId);
      const name = c ? clientLabel(c) : "the client";
      toast({
        title: `Linked ${count} job${count === 1 ? "" : "s"} to ${name}`,
        description:
          count < jobIds.length
            ? `${jobIds.length - count} belong to a different organisation from this client and were left unlinked.`
            : undefined,
      });
      setChosenJobs((prev) => {
        const { [groupKey]: _done, ...rest } = prev;
        return rest;
      });
      refresh();
    },
    onError: (e) => toast({ title: "Couldn't link jobs", description: (e as Error).message, variant: "destructive" }),
  });

  const exactGroups = groups.filter((g) => g.suggestion?.confidence === "exact");
  const exactJobCount = exactGroups.reduce((n, g) => n + g.jobs.length, 0);
  const exactClientCount = new Set(exactGroups.map((g) => g.suggestion!.clientId)).size;

  const linkAllExact = useMutation({
    mutationFn: async () => {
      let total = 0;
      for (const g of exactGroups) {
        total += await linkJobs(g.jobs.map((j) => j.id), g.suggestion!.clientId);
      }
      return total;
    },
    onSuccess: (count) => {
      toast({ title: `Linked ${count} job${count === 1 ? "" : "s"} to their clients` });
      refresh();
    },
    onError: (e) => {
      toast({ title: "Some jobs couldn't be linked", description: (e as Error).message, variant: "destructive" });
      refresh();
    },
  });

  return {
    jobsQ, totalQ, clientsQ, clients, clientsById, groups, clientFor, jobsFor, setChosenClient, setChosenJobs,
    link, linkAllExact, exactJobCount, exactClientCount,
  };
}
