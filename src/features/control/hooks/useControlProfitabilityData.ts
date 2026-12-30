import { readPages } from "../dispatchQueues";
/**
 * Data hook for the Profitability Control Page.
 *
 * DATA SOURCES:
 *   - jobs table            → completed jobs: total_price, route_distance_miles, driver_id
 *   - expenses table        → summed per job_id (billable_on_pod or not, all logged cost)
 *   - invoice_expenses      → non-voided amount_charged per job_id: expenses
 *                             recharged to the client on an invoice. Counted as
 *                             revenue, because the cost side already includes
 *                             the underlying expense — omitting it understated
 *                             margin on every job with a recharged train fare etc.
 *   - Driver Pay allocations supply approved earnings and recognised expenses.
 *     Legacy estimates are always marked incomplete when the ledger is unavailable.
 *   - legacy pay terms (UNVERIFIED) via rpc driver_pay_list_legacy_terms (N-01), keyed by jobs.driver_id = driver_profiles.id
 *
 * MARGIN DERIVATION (deliberately conservative — never guesses):
 *   - cost  = sum(expenses for the job) + driverCost
 *   - driverCost is known only when pay_basis is 'per_job' (= pay_rate) or
 *     'per_mile' (= pay_rate * route_distance_miles); 'hourly' and an unset
 *     rate are surfaced as costIncomplete, never treated as zero cost.
 *   - revenue = total_price + recharged expenses; margin = revenue - cost,
 *     margin % = margin / revenue.
 *   A job with costIncomplete=true still shows its known partial cost, so
 *   the KPI totals stay honest about what's actually been logged rather
 *   than silently overstating margin.
 */
import { fetchJobCosts, type JobAmounts } from "@/features/driver-pay/jobCosts";
import { fetchLegacyPayTerms } from "@/lib/driverPayLegacyTerms";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { subDays, subMonths } from "date-fns";
import { includedWithJobId } from "@/features/movex/lib/movexMoney";
import { withPricing } from "@/lib/jobPricingApi";

export type ProfitabilityPeriod = "30d" | "90d" | "12m" | "all";

export const PROFITABILITY_PERIODS: { value: ProfitabilityPeriod; label: string; short: string }[] = [
  { value: "30d", label: "Last 30 days", short: "30d" },
  { value: "90d", label: "Last 90 days", short: "90d" },
  { value: "12m", label: "Last 12 months", short: "12m" },
  { value: "all", label: "All time", short: "all time" },
];

export const DEFAULT_PROFITABILITY_PERIOD: ProfitabilityPeriod = "12m";

export function isProfitabilityPeriod(v: unknown): v is ProfitabilityPeriod {
  return v === "30d" || v === "90d" || v === "12m" || v === "all";
}

function periodSince(period: ProfitabilityPeriod, now: Date = new Date()): string | null {
  switch (period) {
    case "30d":
      return subDays(now, 30).toISOString();
    case "90d":
      return subDays(now, 90).toISOString();
    case "12m":
      return subMonths(now, 12).toISOString();
    case "all":
      return null;
  }
}

export interface ProfitabilityRow {
  /** Alias of jobId — CompactTable keys rows by `id`. */
  id: string;
  jobId: string;
  jobNumber: string | null;
  vehicleReg: string;
  clientName: string | null;
  driverName: string | null;
  completedAt: string;
  revenue: number;
  /** Of `revenue`, the part that is expenses recharged on an invoice. */
  rechargedRevenue: number;
  loggedExpenses: number;
  driverCost: number | null;
  cost: number;
  margin: number;
  marginPct: number | null;
  costIncomplete: boolean;
  costReason?: string;
  /** No price is recorded on the job, so `revenue` leaves it out. */
  priceMissing: boolean;
  driverId: string | null;
}

export interface ProfitabilityKpis {
  jobCount: number;
  totalRevenue: number;
  totalCost: number;
  netMargin: number;
  marginPct: number | null;
  jobsWithIncompleteCost: number;
  /** Counted in `jobCount`, but left out of every sum. */
  jobsWithoutPrice: number;
}

/** Pure, testable. A job with no price is unknown income, not £0, so neither it nor its costs are added in. */
export function profitabilityKpis(rows: ProfitabilityRow[]): ProfitabilityKpis {
  const priced = rows.filter((r) => !r.priceMissing);
  const totalRevenue = priced.reduce((s, r) => s + r.revenue, 0);
  const netMargin = priced.reduce((s, r) => s + r.margin, 0);
  return {
    jobCount: rows.length,
    totalRevenue,
    totalCost: priced.reduce((s, r) => s + r.cost, 0),
    netMargin,
    marginPct: totalRevenue > 0 ? (netMargin / totalRevenue) * 100 : null,
    jobsWithIncompleteCost: rows.filter((r) => r.costIncomplete).length,
    jobsWithoutPrice: rows.length - priced.length,
  };
}

/** Pure, testable: one job's revenue/cost/margin given its inputs. */
export function computeJobMargin(input: {
  totalPrice: number | null;
  routeDistanceMiles: number | null;
  loggedExpenses: number;
  /** Expenses recharged to the client on a non-voided invoice line. */
  rechargedRevenue?: number;
  driverPayRate: number | null;
  driverPayBasis: string | null;
}): {
  revenue: number;
  driverCost: number | null;
  cost: number;
  margin: number;
  marginPct: number | null;
  costIncomplete: boolean;
} {
  const revenue = (input.totalPrice ?? 0) + (input.rechargedRevenue ?? 0);
  let driverCost: number | null = null;
  let costIncomplete = false;

  if (input.driverPayBasis === "per_job" && input.driverPayRate != null) {
    driverCost = input.driverPayRate;
  } else if (
    input.driverPayBasis === "per_mile" &&
    input.driverPayRate != null &&
    input.routeDistanceMiles != null
  ) {
    driverCost = input.driverPayRate * input.routeDistanceMiles;
  } else {
    // No pay rate set, basis is 'hourly' (not yet computable per-job), or a
    // per_mile job with no recorded distance — cost is genuinely unknown,
    // not zero.
    costIncomplete = true;
  }

  const cost = input.loggedExpenses + (driverCost ?? 0);
  const margin = revenue - cost;
  const marginPct = revenue > 0 ? (margin / revenue) * 100 : null;

  return { revenue, driverCost, cost, margin, marginPct, costIncomplete };
}

/**
 * One price covers both cars of a Movex job. The return car's costs belong with
 * that price, so the two are shown as one row instead of one looking like a loss.
 */
export function foldReturnCars(rows: ProfitabilityRow[], includedWith: ReadonlyMap<string, string>): ProfitabilityRow[] {
  const byId = new Map(rows.map((r) => [r.jobId, r]));
  const out: ProfitabilityRow[] = [];
  const add = new Map<string, ProfitabilityRow[]>();
  for (const r of rows) {
    const home = includedWith.get(r.jobId);
    // The outbound car may be outside the period: then the row stays, rather than its costs vanishing.
    if (home && home !== r.jobId && byId.has(home) && !includedWith.has(home)) add.set(home, [...(add.get(home) ?? []), r]);
    else out.push(r);
  }
  return out.map((r) => (add.get(r.jobId) ?? []).reduce((a, b) => {
    const revenue = a.revenue + b.revenue, cost = a.cost + b.cost, margin = revenue - cost;
    return {
      ...a, revenue, cost, margin,
      vehicleReg: `${a.vehicleReg} and ${b.vehicleReg}`,
      jobNumber: [a.jobNumber, b.jobNumber].filter(Boolean).join(" and ") || null,
      driverName: a.driverName === b.driverName ? a.driverName : [a.driverName, b.driverName].filter(Boolean).join(" and ") || null,
      rechargedRevenue: a.rechargedRevenue + b.rechargedRevenue,
      loggedExpenses: a.loggedExpenses + b.loggedExpenses,
      driverCost: a.driverCost == null || b.driverCost == null ? null : a.driverCost + b.driverCost,
      costIncomplete: a.costIncomplete || b.costIncomplete,
      costReason: a.costReason ?? b.costReason,
      marginPct: a.marginPct == null || b.costIncomplete || revenue <= 0 ? null : (margin / revenue) * 100,
    };
  }, r));
}

export function costReason(ledger: Map<string, JobAmounts> | null, amounts?: JobAmounts) {
  if (!ledger) return "Pay records unavailable. Check costs before relying on this margin.";
  if (!amounts) return "No pay record for this job. Costs may include a legacy estimate.";
  if (amounts.payPending) return "Driver pay needs review.";
  if (amounts.incomplete) return "Expense costs need review.";
  return undefined;
}

async function costLines(ids: string[]) {
  const expenses: { job_id: string; amount: number }[] = [];
  const recharges: { job_id: string; amount_charged: number }[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const [logged, billed] = await Promise.all([
      readPages((first, last) => supabase.from("expenses").select("id, job_id, amount", { count: "exact" })
        .eq("is_hidden", false).in("job_id", batch).order("id").range(first, last)),
      readPages((first, last) => supabase.from("invoice_expenses").select("id, job_id, amount_charged", { count: "exact" })
        .eq("voided", false).in("job_id", batch).order("id").range(first, last)),
    ]);
    expenses.push(...logged);
    recharges.push(...billed);
  }
  return { expenses, recharges };
}

export function useProfitabilityData(period: ProfitabilityPeriod) {
  return useQuery({
    queryKey: ["control-profitability", period],
    queryFn: async () => {
      const since = periodSince(period);

      const jobsRaw = await readPages((first, last) => {
        let q = supabase.from("jobs")
          .select("id, external_job_number, vehicle_reg, client_name, client_company, driver_id, driver_name, route_distance_miles, completed_at", { count: "exact" })
          .eq("status", "completed").eq("is_hidden", false).eq("is_test", false).not("completed_at", "is", null);
        if (since) q = q.gte("completed_at", since);
        return q.order("id").range(first, last);
      });
      const jobs = await withPricing(jobsRaw ?? []);

      const jobIds = (jobs ?? []).map((j) => j.id);
      const driverIds = Array.from(new Set((jobs ?? []).map((j) => j.driver_id).filter((id): id is string => !!id)));

      const [{ expenses, recharges }, driversRes, ledger] = await Promise.all([
        costLines(jobIds),
        // N-01: legacy pay terms come from the admin-scoped RPC, not driver_profiles.
        fetchLegacyPayTerms(driverIds).then(
          (m) => ({ data: m, error: null as Error | null }),
          (e: unknown) => ({ data: null, error: e instanceof Error ? e : new Error(String(e)) }),
        ),
        fetchJobCosts(jobIds).catch(() => null),
      ]);
      const rechargedByJob = new Map<string, number>();
      for (const r of recharges) {
        if (!r.job_id) continue;
        rechargedByJob.set(r.job_id, (rechargedByJob.get(r.job_id) ?? 0) + (Number(r.amount_charged) || 0));
      }
      // A missing legacy rate must never mask approved ledger costs.

      const expensesByJob = new Map<string, number>();
      for (const e of expenses) {
        expensesByJob.set(e.job_id, (expensesByJob.get(e.job_id) ?? 0) + (Number(e.amount) || 0));
      }
      const driverById = new Map<string, { pay_rate: number | null; pay_basis: string | null }>();
      for (const [id, t] of driversRes.data ?? new Map()) {
        driverById.set(id, { pay_rate: t.payRate, pay_basis: t.payBasis });
      }

      const includedWith = new Map<string, string>();
      for (const j of jobs) { const home = includedWithJobId(j); if (home) includedWith.set(j.id, home); }
      const rows: ProfitabilityRow[] = foldReturnCars((jobs ?? []).map((j) => {
        const driver = j.driver_id ? driverById.get(j.driver_id) : undefined;
        const amounts = ledger?.get(j.id);
        const loggedExpenses = amounts?.expenses ?? expensesByJob.get(j.id) ?? 0;
        const knownPay = amounts?.payPending && !amounts.remuneration ? null : amounts?.remuneration;
        const computed = computeJobMargin({
          totalPrice: j.total_price,
          routeDistanceMiles: j.route_distance_miles,
          loggedExpenses,
          rechargedRevenue: rechargedByJob.get(j.id) ?? 0,
          driverPayRate: amounts ? knownPay : driver?.pay_rate ?? null,
          driverPayBasis: amounts ? "per_job" : driver?.pay_basis ?? null,
        });
        return {
          id: j.id,
          jobId: j.id,
          jobNumber: j.external_job_number,
          vehicleReg: j.vehicle_reg,
          clientName: j.client_company || j.client_name,
          driverName: j.driver_name,
          completedAt: j.completed_at as string,
          revenue: computed.revenue,
          rechargedRevenue: rechargedByJob.get(j.id) ?? 0,
          loggedExpenses,
          driverCost: computed.driverCost,
          cost: computed.cost,
          margin: computed.margin,
          marginPct: !amounts || amounts.incomplete ? null : computed.marginPct,
          costIncomplete: computed.costIncomplete || !amounts || amounts.incomplete,
          costReason: costReason(ledger, amounts),
          priceMissing: j.total_price == null,
          driverId: j.driver_id,
        };
      }), includedWith);

      // Worst margin first. A job with no price has no margin to rank, so it goes last.
      rows.sort((a, b) => Number(a.priceMissing) - Number(b.priceMissing) || a.margin - b.margin);

      return { rows, kpis: profitabilityKpis(rows) };
    },
    staleTime: 30_000,
  });
}
