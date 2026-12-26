/** Loads what jobMoney needs. Read-only: the driver's rate is an estimate and is never used to pay anyone. */
import { useQuery } from "@tanstack/react-query";
import { findAlreadyInvoicedJobs } from "@/features/invoicing/api/createInvoice";
import { useJobExpenses } from "@/hooks/useExpenses";
import { supabase } from "@/integrations/supabase/client";
import { fetchJobCosts } from "@/features/driver-pay/jobCosts";
import { fetchLegacyPayTerms } from "@/lib/driverPayLegacyTerms";
import { fetchSelfBilledClientIds } from "@/lib/selfBilledClients";
import { JOB_STATUS } from "@/lib/statusConfig";
import type { DeskJob } from "./jobFacts";
import { billingState, jobMoney } from "./jobMoney";

/** Undefined while loading, null when it failed: unknown is kept apart from none. */
const settled = <T,>(q: { data: T | undefined; isError: boolean }): T | null | undefined => q.data ?? (q.isError ? null : undefined);

export function useJobMoney(job: DeskJob) {
  const expenses = useJobExpenses(job.id);
  const recharged = useQuery({
    queryKey: ["invoicing", "job-recharges", job.id],
    queryFn: async () => {
      const { data, error } = await supabase.from("invoice_expenses").select("job_id, amount_charged").eq("voided", false).in("job_id", [job.id]);
      if (error) throw error;
      return ((data ?? []) as { amount_charged: number }[]).reduce((sum, r) => sum + (Number(r.amount_charged) || 0), 0);
    },
    staleTime: 30_000,
  });
  const pay = useQuery({
    queryKey: ["driver-job-costs", job.id, job.driver_id],
    queryFn: async () => {
      const totals = (await fetchJobCosts([job.id]).catch(()=>null))?.get(job.id);
      if (totals) return {rate: totals.payPending && !totals.remuneration ? null : totals.remuneration, basis:"per_job", totals};
      const terms = (await fetchLegacyPayTerms([job.driver_id!])).get(job.driver_id!);
      return { rate: terms?.payRate ?? null, basis: terms?.payBasis ?? null };
    },
    enabled: !!job.driver_id, staleTime: 60_000, retry: false,
  });
  const closed = job.status === JOB_STATUS.COMPLETED;
  const invoiced = useQuery({
    queryKey: ["invoicing", "job-invoiced", job.id],
    queryFn: async () => (await findAlreadyInvoicedJobs([job.id])).has(job.id),
    enabled: closed, staleTime: 30_000,
  });
  const selfBilled = useQuery({
    queryKey: ["clients", "self-billed"],
    queryFn: async () => [...(await fetchSelfBilledClientIds())],
    enabled: closed && invoiced.data === false && !!job.client_id, staleTime: 60_000,
  });
  return {
    money: jobMoney({
      price: job.total_price, routeMiles: job.route_distance_miles ?? null, hasDriver: !!job.driver_id,
      expenses: settled(expenses), recharged: settled(recharged), pay: settled(pay),
    }),
    expenseCount: expenses.data?.length ?? null,
    billing: billingState(job, invoiced.data, selfBilled.data?.includes(job.client_id ?? "")),
    billingFailed: closed && (invoiced.isError || selfBilled.isError),
    retry: () => { for (const q of [expenses, recharged, pay, invoiced, selfBilled]) if (q.isError) void q.refetch(); },
    failed: expenses.isError || recharged.isError || invoiced.isError || selfBilled.isError,
  };
}
