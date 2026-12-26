/**
 * What each client needs from the office, and what they are worth right now:
 * details an invoice can't go out without, money owed, and finished work not
 * yet billed. Pure rules.
 */
import type { Tables } from "@/integrations/supabase/types";
import { isSelfBilled } from "@/lib/billingMethod";
import { formatGbp } from "@/lib/formatDisplay";
import { outstanding, type AccountInvoice } from "@/features/accounts/lib/accountsReports";
import type { ClientBillSummary, ReadyToBillSummary } from "@/features/invoicing/lib/readyToBill";
import { countWord, plural } from "../planTime";
import type { OrgFact, Tone } from "../platform/orgHealth";
import { listText } from "../platform/when";

/** `billing_method` is newer than the generated types, and missing on a database without it. */
export type ClientRow = Tables<"clients"> & { billing_method?: string | null };
export type UnpaidInvoice = Pick<AccountInvoice, "status" | "document_type" | "total" | "due_date"> & { client_id: string | null };

export interface Owed { count: number; total: number; late: number; lateTotal: number; oldestDays: number }
export type ClientNeedKind = "late" | "email" | "address" | "terms";
export interface ClientNeed { kind: ClientNeedKind; tone: Tone; text: string }

export interface ClientLine {
  id: string;
  row: ClientRow;
  name: string;
  /** The person, when the record names one besides the business. */
  person: string | null;
  email: string | null;
  phone: string | null;
  gone: boolean;
  selfBilled: boolean;
  /** Null when it couldn't be read. */
  owed: Owed | null;
  bill: ClientBillSummary | null | undefined;
  needs: ClientNeed[];
}

const text = (v: string | null | undefined) => v?.trim() || null;
export const clientName = (c: Pick<ClientRow, "name" | "company">) => text(c.company) ?? text(c.name) ?? "Unnamed client";
export const invoiceEmail = (c: ClientRow) => text(c.billing_email) ?? text(c.email);
export const invoiceAddress = (c: ClientRow) => text(c.billing_address) ?? text(c.address);
export const mainPhone = (c: ClientRow) => text(c.main_phone) ?? text(c.phone);

const TYPES: Record<string, string> = { dealer: "Dealer", auction: "Auction", leasing: "Leasing", fleet: "Fleet", trade: "Trade", private: "Private customer", other: "Other" };
export const CLIENT_TYPES = Object.entries(TYPES).map(([k, v]) => [k, v] as const);
export const typeText = (v: string | null) => (v ? TYPES[v] ?? v.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : null);
export const TERMS: (readonly [string, string])[] = [["Due on receipt", "Due on receipt"], ["Net 7", "7 days"], ["Net 14", "14 days"], ["Net 30", "30 days"], ["Net 60", "60 days"]];
export const termsText = (v: string | null) => (text(v) ? TERMS.find(([k]) => k === v)?.[1] ?? text(v) : null);
export const RATES: (readonly [string, string])[] = [["per_mile", "Per mile"], ["per_job", "Per job"], ["hourly", "Hourly"], ["bespoke", "Quoted each time"]];

const daysLate = (due: string | null, today: string) => (due ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${due.slice(0, 10)}T00:00:00Z`)) / 86_400_000) : 0);

/** Sent and not paid, for each client. An invoice with no due date is owed but can't be late. */
export function owedByClient(invoices: UnpaidInvoice[], today: string): { byClient: Map<string, Owed>; unattached: number } {
  const byClient = new Map<string, Owed>();
  let unattached = 0;
  for (const inv of invoices) {
    const amount = outstanding(inv as AccountInvoice);
    if (amount <= 0) continue;
    if (!inv.client_id) { unattached++; continue; }
    const o = byClient.get(inv.client_id) ?? { count: 0, total: 0, late: 0, lateTotal: 0, oldestDays: 0 };
    const days = daysLate(inv.due_date, today);
    o.count++;
    o.total = Math.round((o.total + amount) * 100) / 100;
    if (days > 0) { o.late++; o.lateTotal = Math.round((o.lateTotal + amount) * 100) / 100; o.oldestDays = Math.max(o.oldestDays, days); }
    byClient.set(inv.client_id, o);
  }
  return { byClient, unattached };
}

const NOTHING_OWED: Owed = { count: 0, total: 0, late: 0, lateTotal: 0, oldestDays: 0 };
export const billOf = (id: string, ready: ReadyToBillSummary | null) => (ready ? ready.clients.find((c) => c.clientId === id) ?? ready.selfBilled.find((c) => c.clientId === id) ?? null : undefined);

export function clientLine(row: ClientRow, owed: Map<string, Owed> | null, ready: ReadyToBillSummary | null): ClientLine {
  const name = clientName(row);
  const gone = !row.is_active;
  const selfBilled = isSelfBilled(row);
  const money = owed ? owed.get(row.id) ?? NOTHING_OWED : null;
  const person = text(row.contact_name) ?? (text(row.name) !== name ? text(row.name) : null);
  const needs: ClientNeed[] = [];
  if (money?.late) needs.push({ kind: "late", tone: "danger", text: `${formatGbp(money.lateTotal)} is overdue` });
  // A client who bills themselves never gets an invoice from us, and an archived one gets no new ones.
  if (!selfBilled && !gone) {
    if (!invoiceEmail(row)) needs.push({ kind: "email", tone: "warning", text: "No email for invoices" });
    if (!invoiceAddress(row)) needs.push({ kind: "address", tone: "warning", text: "No address for invoices" });
    if (!text(row.payment_terms)) needs.push({ kind: "terms", tone: "warning", text: "No payment terms" });
  }
  return { id: row.id, row, name, person, email: invoiceEmail(row) ?? text(row.contact_email), phone: text(row.contact_mobile) ?? mainPhone(row), gone, selfBilled, owed: money, bill: billOf(row.id, ready), needs };
}

const rank = (l: ClientLine) => (l.gone && !l.needs.length ? 3 : l.needs[0]?.tone === "danger" ? 0 : l.needs.length ? 1 : 2);
export const byClientNeed = (a: ClientLine, b: ClientLine) => rank(a) - rank(b) || (b.owed?.lateTotal ?? 0) - (a.owed?.lateTotal ?? 0) || (b.bill?.value ?? 0) - (a.bill?.value ?? 0) || a.name.localeCompare(b.name);

/** "4 jobs, £520.00", with any job that has no price said rather than counted as nothing. */
export function billText(bill: ClientLine["bill"]): { main: string; sub: string } {
  if (bill === undefined) return { main: "Not checked", sub: "" };
  if (!bill?.jobs) return { main: "Nothing", sub: "" };
  const unpriced = bill.unpriced ? `${bill.unpriced === bill.jobs ? "no" : plural(bill.unpriced, "job")} ${bill.unpriced === bill.jobs ? "price set" : "without a price"}` : "";
  return { main: bill.unpriced === bill.jobs ? plural(bill.jobs, "job") : formatGbp(bill.value), sub: bill.unpriced === bill.jobs ? "No price set" : [plural(bill.jobs, "job"), unpriced].filter(Boolean).join(", ") };
}

export function headingOf(line: ClientLine): string {
  const [first] = line.needs;
  if (!first) return line.gone ? `${line.name} is archived` : line.bill?.jobs ? `${line.name} has work to ${line.selfBilled ? "record" : "bill"}` : `${line.name} is all set`;
  if (first.kind === "late") return `${line.name} has an overdue ${line.owed!.late === 1 ? "invoice" : "balance"}`;
  return `${line.name} can't be invoiced properly yet`;
}

/** What is missing, then money, then how they are invoiced. */
export function clientFacts(line: ClientLine): OrgFact[] {
  const { owed, bill, row } = line;
  const facts: OrgFact[] = [];
  if (owed?.late) facts.push({ tone: "alert", text: `${plural(owed.late, "invoice")} overdue, the oldest by ${plural(owed.oldestDays, "day")}` });
  facts.push(...line.needs.filter((n) => n.kind !== "late").map((n): OrgFact => ({ tone: "alert", text: n.kind === "terms" ? "No payment terms, so invoices have no due date" : n.text })));
  if (!owed) facts.push({ tone: "none", text: "What they owe couldn't be checked" });
  else if (owed.count > owed.late) facts.push({ tone: "none", text: `${owed.late ? "Another " : ""}${formatGbp(Math.round((owed.total - owed.lateTotal) * 100) / 100)} owed, not late yet` });
  else if (!owed.count) facts.push({ tone: "ok", text: "Nothing owed" });
  if (bill === undefined) facts.push({ tone: "none", text: "Work to bill couldn't be checked" });
  else if (bill?.jobs) {
    const known = bill.jobs - bill.unpriced;
    facts.push({ tone: "none", text: `${plural(bill.jobs, "finished job")} not ${line.selfBilled ? "recorded as billed" : "billed"} yet${known ? `, ${formatGbp(bill.value)}` : ""}` });
    if (bill.unpriced) facts.push({ tone: "alert", text: `${bill.unpriced === 1 ? "1 of those has" : `${bill.unpriced} of those have`} no price` });
  }
  if (line.selfBilled) facts.push({ tone: "ok", text: "They raise the invoices and send us the paid copy" });
  else if (termsText(row.payment_terms)) facts.push({ tone: "ok", text: `Payment terms are ${/^\d/.test(termsText(row.payment_terms)!) ? termsText(row.payment_terms) : termsText(row.payment_terms)!.toLowerCase()}` });
  return facts;
}

/** The gaps in the record worth filling, in words that finish "Add ...". */
export const gapsOf = (line: ClientLine) => line.needs.filter((n) => n.kind !== "late").map((n) => (n.kind === "email" ? "an email for invoices" : n.kind === "address" ? "their invoice address" : "payment terms"));

export type ShowClients = "active" | "needs" | "owes" | "bill" | "archived";
export const SHOW_CLIENTS: (readonly [ShowClients, string])[] = [["active", "Current clients"], ["needs", "Needs something"], ["owes", "Owes money"], ["bill", "Work to bill"], ["archived", "Archived"]];

export function findClients(lines: ClientLine[], show: ShowClients, search: string): ClientLine[] {
  const want = search.trim().toLowerCase();
  return lines.filter((l) => {
    const inView = show === "needs" ? l.needs.length > 0 : show === "owes" ? !!l.owed?.count : show === "bill" ? !!l.bill?.jobs : show === "archived" ? l.gone : !l.gone || l.needs.length > 0;
    return inView && (!want || [l.name, l.row.name, l.row.trading_name, l.person, l.email, l.row.email, l.phone].some((v) => v?.toLowerCase().includes(want)));
  });
}

export function clientsHeadline(lines: ClientLine[], checked: { owed: boolean; bill: boolean }): { title: string; detail: string } {
  const current = lines.filter((l) => !l.gone);
  if (!lines.length) return { title: "You have no clients yet.", detail: "Add one, and their jobs can be invoiced." };
  const late = lines.filter((l) => l.owed?.late);
  const gaps = lines.filter((l) => l.needs.some((n) => n.kind !== "late"));
  const billable = lines.filter((l) => l.bill?.jobs && !l.selfBilled);
  const value = billable.reduce((s, l) => s + (l.bill?.value ?? 0), 0);
  const gapText = gaps.length ? `${gaps.length === 1 ? `${gaps[0].name} is` : `${countWord(gaps.length, true)} are`} missing ${listText([...new Set(gaps.flatMap(gapsOf))].map((g) => g.replace(/^their/, "an")))}.` : "";
  const billing = value ? `${formatGbp(value)} of finished work is ready to bill.` : "";
  const detail = [gapText, billing, !checked.owed ? "What they owe couldn't be checked." : ""].filter(Boolean).join(" ");
  if (late.length) {
    const total = late.reduce((s, l) => s + l.owed!.lateTotal, 0);
    return { title: `${late.length === 1 ? `${late[0].name} owes` : `${countWord(late.length, true)} clients owe`} ${formatGbp(total)} that is overdue.`, detail };
  }
  if (gaps.length) return { title: `${countWord(gaps.length, true)} ${gaps.length === 1 ? "client needs" : "clients need"} details for their invoices.`, detail };
  const all = `${plural(current.length, "current client")}.`;
  if (!checked.owed) return { title: `You have ${plural(current.length, "current client")}.`, detail };
  return { title: "No client is late paying.", detail: [all, billing].filter(Boolean).join(" ") };
}

export const clientHref = (id: string, from?: string) => `/control/clients/${id}${from ? `?from=${encodeURIComponent(from)}` : ""}`;
export const clientEditHref = (id: string, part?: string) => `/control/clients/${id}/complete${part ? `#${part}` : ""}`;
export const LINK_JOBS = "/control/clients/link-jobs";
export const CLIENTS = "/control/clients";
