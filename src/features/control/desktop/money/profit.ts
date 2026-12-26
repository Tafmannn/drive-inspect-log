/** What each finished job left after the costs on record. A cost or price that isn't known is said, never counted as nothing. Pure rules. */
import { formatGbp } from "@/lib/formatDisplay";
import type { ProfitabilityRow } from "../../hooks/useControlProfitabilityData";
import { countWord, plural } from "../planTime";
import type { OrgFact, Tone } from "../platform/orgHealth";

export type ShowProfit = "all" | "lost" | "price" | "pay";
export const SHOW_PROFIT: (readonly [ShowProfit, string])[] = [["all", "All finished jobs"], ["lost", "Lost money"], ["price", "No price"], ["pay", "Driver pay not known"]];

const incompleteLabel = (r:ProfitabilityRow) => r.driverCost==null?"before driver pay":"provisional · review costs";
const pennies = (n: number) => Math.round(n * 100) / 100;
export const lostMoney = (r: ProfitabilityRow) => !r.priceMissing && r.margin < 0;

export function leftText(r: ProfitabilityRow): { main: string; sub: string; tone: Tone | undefined } {
  if (r.priceMissing) return { main: "Not known", sub: "No price", tone: "warning" };
  const main = r.margin < 0 ? `Lost ${formatGbp(-r.margin)}` : formatGbp(r.margin);
  if (r.margin < 0) return { main, sub: r.costIncomplete ? incompleteLabel(r) : "", tone: "danger" };
  const percentage = r.marginPct == null ? "" : `${Math.round(r.marginPct)}% of the price`;
  return { main, sub: r.costIncomplete ? incompleteLabel(r) : percentage, tone: undefined };
}

/** Lost money first, then jobs with no price, then the smallest amount left. */
const rank = (r: ProfitabilityRow) => (lostMoney(r) ? 0 : r.priceMissing ? 1 : 2);
export const byProfitNeed = (a: ProfitabilityRow, b: ProfitabilityRow) => rank(a) - rank(b) || a.margin - b.margin || b.completedAt.localeCompare(a.completedAt);

export function findProfit(rows: ProfitabilityRow[], show: ShowProfit, search: string): ProfitabilityRow[] {
  const want = search.trim().toLowerCase();
  return rows.filter((r) => (show === "all" || (show === "lost" ? lostMoney(r) : show === "price" ? r.priceMissing : r.costIncomplete)) && (!want || [r.jobNumber, r.vehicleReg, r.clientName, r.driverName].some((v) => v?.toLowerCase().includes(want))));
}

const WHEN: Record<string, string> = { "30d": "in the last 30 days", "90d": "in the last 90 days", "12m": "in the last 12 months", all: "so far" };
/** A job with no price is left out of the sums. Counting its costs alone would look like a loss. */
export function profitHeadline(rows: ProfitabilityRow[], period: string): { title: string; detail: string } {
  const when = WHEN[period];
  if (!rows.length) return { title: `No jobs finished ${when}.`, detail: "" };
  const priced = rows.filter((r) => !r.priceMissing);
  const unpriced = rows.length - priced.length;
  if (!priced.length) return { title: `No finished job ${when} has a price.`, detail: "Set the prices to see what each one left." };
  const sum = (of: (r: ProfitabilityRow) => number) => pennies(priced.reduce((s, r) => s + of(r), 0));
  const left = sum((r) => r.margin);
  const unpaid = priced.filter((r) => r.costIncomplete&&r.driverCost==null).length;
  const provisional = priced.filter(r=>r.costIncomplete&&r.driverCost!=null).length;
  const title = left < 0 ? `Costs came to ${formatGbp(-left)} more than you charged ${when}.` : `${formatGbp(left)} left from ${plural(priced.length, "job")} ${when}.`;
  return {
    title,
    detail: [
      `You charged ${formatGbp(sum((r) => r.revenue))} and ${formatGbp(sum((r) => r.cost))} of costs are recorded.`,
      provisional && `Costs for ${provisional} jobs still need review. The contribution is provisional.`,
      unpaid && `Driver pay isn't known for ${unpaid === priced.length ? "any of them" : `${unpaid} of them`}, so the real figure is lower.`,
      unpriced && `${countJobs(unpriced)} ${unpriced === 1 ? "has no price and isn't" : "have no price and aren't"} counted.`,
    ].filter(Boolean).join(" "),
  };
}

export function profitHeading(r: ProfitabilityRow): string {
  if (r.priceMissing) return "This job has no price";
  if (r.margin < 0) return `This job lost ${formatGbp(-r.margin)}`;
  return `${formatGbp(r.margin)} left ${r.costIncomplete ? incompleteLabel(r) : "after costs"}`;
}
export function profitFacts(r: ProfitabilityRow): OrgFact[] {
  const out: OrgFact[] = [r.priceMissing ? { tone: "alert", text: "What you charged isn't recorded" } : { tone: "ok", text: "The price is recorded" }];
  out.push(r.driverCost == null ? { tone: "alert", text: r.driverId ? "Driver pay couldn't be worked out from their pay rate" : "No driver is recorded, so their pay isn't known" } : { tone: "ok", text: "Check the job ledger for approved pay and outstanding costs" });
  if (!r.loggedExpenses) out.push({ tone: "none", text: "No fuel or other expenses are recorded" });
  return out;
}

export const NO_CLIENT = "No client recorded";
export interface ClientProfit { name: string; jobs: number; revenue: number; cost: number; left: number; unpriced: number; unpaid: number; share: number | null }
/** Each client's jobs added up, most left first. Jobs with no price are counted but not added in. */
export function byClient(rows: ProfitabilityRow[]): ClientProfit[] {
  const map = new Map<string, ClientProfit>();
  for (const r of rows) {
    const name = r.clientName?.trim() || NO_CLIENT;
    const key = name.toLowerCase();
    const c = map.get(key) ?? { name, jobs: 0, revenue: 0, cost: 0, left: 0, unpriced: 0, unpaid: 0, share: null };
    if (r.priceMissing) { map.set(key, { ...c, jobs: c.jobs + 1, unpriced: c.unpriced + 1 }); continue; }
    map.set(key, { ...c, jobs: c.jobs + 1, revenue: pennies(c.revenue + r.revenue), cost: pennies(c.cost + r.cost), left: pennies(c.left + r.margin), unpaid: c.unpaid + (r.costIncomplete ? 1 : 0) });
  }
  return [...map.values()].map((c) => ({ ...c, share: !c.unpaid && c.revenue > 0 ? c.left / c.revenue : null })).sort((a, b) => b.left - a.left || a.name.localeCompare(b.name));
}
export const countJobs = (n: number) => `${countWord(n, true)} ${n === 1 ? "job" : "jobs"}`;
