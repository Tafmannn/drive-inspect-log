/** What was spent, on what, and which of it has no receipt to back it up. Pure rules. */
import type { ExpenseWithJob } from "@/lib/expenseApi";
import { formatGbp } from "@/lib/formatDisplay";
import { countWord, plural } from "../planTime";
import type { OrgFact } from "../platform/orgHealth";
import { dayText } from "../platform/when";
import { inSentence } from "../jobs/jobLines";

export type ShowSpending = "all" | "without" | "with";
export const SHOW_SPENDING: (readonly [ShowSpending, string])[] = [["all", "All expenses"], ["without", "No receipt"], ["with", "Has a receipt"]];
export type SpendingPeriod = "7d" | "30d" | "12m" | "all";
export const PERIODS: (readonly [SpendingPeriod, string])[] = [["7d", "7 days"], ["30d", "30 days"], ["12m", "12 months"], ["all", "All time"]];
export const periodWords = (p: SpendingPeriod) => (p === "all" ? "so far" : `in the last ${PERIODS.find(([k]) => k === p)![1]}`);

const pennies = (n: number) => Math.round(n * 100) / 100;
export const total = (rows: { amount: number }[]) => pennies(rows.reduce((s, r) => s + (Number(r.amount) || 0), 0));
export const hasReceipt = (e: ExpenseWithJob) => e.receipts.length > 0;

/** The first day a period covers, or null for all of it. `today` counts as one of the days. */
export function periodStart(p: SpendingPeriod, today: string): string | null {
  if (p === "all") return null;
  const d = new Date(`${today}T00:00:00Z`);
  if (p === "12m") d.setUTCFullYear(d.getUTCFullYear() - 1);
  else d.setUTCDate(d.getUTCDate() - (p === "7d" ? 6 : 29));
  return d.toISOString().slice(0, 10);
}
export const inPeriod = <T extends { date: string }>(rows: T[], p: SpendingPeriod, today: string): T[] => { const from = periodStart(p, today); return from ? rows.filter((r) => r.date.slice(0, 10) >= from) : rows; };

/** No receipt first, then the newest. */
export const bySpendingNeed = (a: ExpenseWithJob, b: ExpenseWithJob) => Number(hasReceipt(a)) - Number(hasReceipt(b)) || b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at);

export function findSpending(rows: ExpenseWithJob[], show: ShowSpending, search: string): ExpenseWithJob[] {
  const want = search.trim().toLowerCase();
  return rows.filter((r) => (show === "all" || hasReceipt(r) === (show === "with")) && (!want || [r.job_number, r.job_reg, r.category, r.label, r.notes, r.supplier].some((v) => v?.toLowerCase().includes(want))));
}

export interface CategoryTotal { name: string; amount: number; count: number; share: number }
/** Largest first. Past `most` the rest are added together, so the parts always make the whole. */
export function byCategory(rows: { category: string; amount: number }[], most = 6): CategoryTotal[] {
  const map = new Map<string, { amount: number; count: number }>();
  for (const r of rows) {
    const name = r.category?.trim() || "No category";
    const e = map.get(name) ?? { amount: 0, count: 0 };
    map.set(name, { amount: e.amount + (Number(r.amount) || 0), count: e.count + 1 });
  }
  const all = [...map].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  const sum = all.reduce((s, c) => s + c.amount, 0);
  const rest = all.length > most ? all.splice(most - 1) : [];
  if (rest.length) all.push({ name: "Everything else", amount: rest.reduce((s, c) => s + c.amount, 0), count: rest.reduce((s, c) => s + c.count, 0) });
  return all.map((c) => ({ ...c, amount: pennies(c.amount), share: sum > 0 ? c.amount / sum : 0 }));
}

export function spendingHeadline(rows: ExpenseWithJob[], today: string): { title: string; detail: string } {
  if (!rows.length) return { title: "No expenses are recorded yet.", detail: "They show here when a driver or the office adds one to a job." };
  const bare = rows.filter((r) => !hasReceipt(r));
  const week = total(inPeriod(rows, "7d", today));
  const spent = week ? `${formatGbp(week)} spent in the last 7 days.` : "Nothing spent in the last 7 days.";
  if (!bare.length) return { title: "Every expense has a receipt.", detail: spent };
  return { title: `${countWord(bare.length, true)} ${bare.length === 1 ? "expense has" : "expenses have"} no receipt.`, detail: `${formatGbp(total(bare))} with nothing to back it up. ${spent}` };
}

export function spendingFacts(e: ExpenseWithJob, today: string): OrgFact[] {
  const n = e.receipts.length;
  return [
    { tone: n ? "ok" : "alert", text: n ? (n === 1 ? "The receipt is attached" : `${n} receipts are attached`) : "No receipt is attached" },
    { tone: "none", text: `Paid ${inSentence(dayText(e.date, today))}${e.supplier ? ` to ${e.supplier}` : ""}` },
    { tone: "none", text: e.billable_on_pod ? "Marked to charge to the client" : "Not marked to charge to the client" },
    ...(e.vat_amount ? [{ tone: "none" as const, text: `Includes ${formatGbp(Number(e.vat_amount))} VAT` }] : []),
  ];
}
export const jobText = (e: ExpenseWithJob) => e.job_reg || e.job_number || null;
export const countText = (n: number) => plural(n, "expense");
