/**
 * What each invoice needs next, and what stops a finished job going on one.
 * Pure rules: the figures and the checks themselves belong to the invoicing code.
 */
import { formatGbp } from "@/lib/formatDisplay";
import { filterInvoices, type InvoiceStatusFilter } from "@/features/invoicing/components/InvoiceList";
import { displayStatus, type InvoiceDisplayStatus } from "@/features/invoicing/lib/invoiceMath";
import type { ClientBillSummary, ReadyToBillSummary } from "@/features/invoicing/lib/readyToBill";
import type { EligibleJob } from "@/features/invoicing/hooks/useInvoicePrepData";
import type { InvoiceRecord } from "@/features/invoicing/hooks/useInvoices";
import type { InvoiceEmailRequest } from "@/features/invoicing/api/invoiceEmailQueue";
import { countWord, plural } from "../planTime";
import type { OrgFact, Tone } from "../platform/orgHealth";
import { dayText } from "../platform/when";
import { inSentence } from "../jobs/jobLines";

export const INVOICES = "/control/invoice-prep";
export const invoiceClientHref = (id: string) => `${INVOICES}?clientId=${id}`;

export const SHOW_INVOICES: (readonly [InvoiceStatusFilter, string])[] = [
  ["all", "Every invoice"], ["unpaid", "Not paid yet"], ["overdue", "Late"], ["sent", "Sent, not due yet"], ["draft", "Drafts"], ["paid", "Paid"], ["cancelled", "Cancelled"], ["credit", "Credit notes"],
];

const DAY = 86_400_000;
export const billedTo = (inv: Pick<InvoiceRecord, "client_company" | "client_name">) => (inv.client_company?.trim() || inv.client_name?.trim()) || "No client name";
const isCredit = (inv: InvoiceRecord) => inv.document_type === "credit_note";
const total = (inv: InvoiceRecord) => (inv.total == null ? null : Number(inv.total));
export const amountText = (inv: InvoiceRecord) => { const t = total(inv); return t == null ? "Not known" : t < 0 ? `-${formatGbp(-t)}` : formatGbp(t); };
export const daysLate = (inv: Pick<InvoiceRecord, "due_date">, today: string) => (inv.due_date ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${inv.due_date.slice(0, 10)}T00:00:00Z`)) / DAY) : 0);

export function statusOf(inv: InvoiceRecord, today: string): { key: InvoiceDisplayStatus | "credit"; text: string; tone?: Tone } {
  if (isCredit(inv)) return { key: "credit", text: "Credit note" };
  const key = displayStatus(inv, today);
  if (key === "overdue") return { key, text: `${plural(daysLate(inv, today), "day")} late`, tone: "danger" };
  if (key === "sent") return { key, text: inv.due_date ? `Due ${inSentence(dayText(inv.due_date, today))}` : "Sent, no due date", tone: undefined };
  if (key === "draft") return { key, text: "Not sent", tone: "warning" };
  if (key === "paid") return { key, text: "Paid", tone: "success" };
  return { key, text: "Cancelled", tone: "muted" };
}

const RANK: Record<string, number> = { overdue: 0, draft: 1, sent: 2, paid: 3, credit: 4, cancelled: 5 };
/** Late first and the longest late at the top, then drafts, then the next due. Finished ones are newest first. */
export function byInvoiceNeed(today: string) {
  const rank = (i: InvoiceRecord) => RANK[statusOf(i, today).key] ?? 6;
  return (a: InvoiceRecord, b: InvoiceRecord) => {
    const r = rank(a);
    if (r !== rank(b)) return r - rank(b);
    if (r === 0 || r === 2) return (a.due_date ?? "9").localeCompare(b.due_date ?? "9");
    return (b.issue_date ?? b.created_at).localeCompare(a.issue_date ?? a.created_at);
  };
}
export const findInvoices = (rows: InvoiceRecord[], show: InvoiceStatusFilter, search: string, today: string) => filterInvoices(rows, { status: show, search }, today);

export const sumBill = (rows: ClientBillSummary[]) => rows.reduce((s, c) => ({ jobs: s.jobs + c.jobs, value: Math.round((s.value + c.value) * 100) / 100, unpriced: s.unpriced + c.unpriced }), { jobs: 0, value: 0, unpriced: 0 });

/** Null for either half that couldn't be read, so nothing is called clear without looking. */
export function invoicesHeadline(ready: ReadyToBillSummary | null, invoices: InvoiceRecord[] | null, today: string): { title: string; detail: string } {
  const bill = ready ? sumBill(ready.clients) : null;
  const late = invoices?.filter((i) => statusOf(i, today).key === "overdue") ?? [];
  const drafts = invoices?.filter((i) => statusOf(i, today).key === "draft") ?? [];
  const lateText = late.length ? `${countWord(late.length, true)} ${late.length === 1 ? "invoice is" : "invoices are"} late, ${formatGbp(late.reduce((s, i) => s + (total(i) ?? 0), 0))} in all.` : "";
  const draftText = drafts.length ? `${countWord(drafts.length, true)} ${drafts.length === 1 ? "draft hasn't" : "drafts haven't"} been sent.` : "";
  const selfText = ready?.selfBilled.length ? `${countWord(ready.selfBilled.length, true)} ${ready.selfBilled.length === 1 ? "client still has" : "clients still have"} to send you their own invoice.` : "";
  const detail = (...parts: string[]) => parts.filter(Boolean).join(" ");
  if (bill && bill.jobs > 0) {
    const unpriced = bill.unpriced ? `${countWord(bill.unpriced, true)} ${bill.unpriced === 1 ? "job has" : "jobs have"} no price and ${bill.unpriced === 1 ? "isn't" : "aren't"} counted.` : "";
    const who = ready!.clients.length;
    return { title: bill.value > 0 ? `${formatGbp(bill.value)} is ready to invoice.` : `${countWord(bill.jobs, true)} finished ${bill.jobs === 1 ? "job needs" : "jobs need"} a price before invoicing.`, detail: detail(`${plural(bill.jobs, "finished job")} for ${plural(who, "client")}.`, bill.value > 0 ? unpriced : "", lateText, draftText) };
  }
  if (late.length) return { title: lateText, detail: detail(bill ? "No finished work is waiting to be invoiced." : "", draftText, selfText) };
  if (drafts.length) return { title: draftText, detail: detail(bill ? "No finished work is waiting to be invoiced." : "", selfText) };
  if (!ready || !invoices) return { title: "Invoices", detail: "" };
  return { title: "Every finished job is invoiced.", detail: detail(selfText, invoices.length ? "Nothing is late." : "Invoices will show here once you raise one.") };
}

/** The facts an invoice carries, as a person would check them. */
export function invoiceFacts(inv: InvoiceRecord, today: string, email?: InvoiceEmailRequest | null): OrgFact[] {
  const s = statusOf(inv, today).key;
  const facts: OrgFact[] = [];
  if (s === "credit") return [{ tone: "none", text: "It takes an earlier invoice off what the client owes" }];
  if (s === "cancelled") return [{ tone: "none", text: inv.cancel_reason ? `Cancelled: ${inv.cancel_reason}` : "Cancelled, with no reason saved" }];
  if (inv.self_billed) facts.push({ tone: "ok", text: "This is the client's own invoice, saved as paid" });
  if (s === "paid") facts.push(inv.paid_at ? { tone: "ok", text: `Paid ${inSentence(dayText(inv.paid_at, today))}` } : { tone: "none", text: "Paid, with no date saved" });
  if (s === "overdue") facts.push({ tone: "alert", text: `Payment was due ${inSentence(dayText(inv.due_date!, today))}` });
  if (s === "sent") facts.push(inv.due_date ? { tone: "ok", text: `Payment is due ${inSentence(dayText(inv.due_date, today))}` } : { tone: "none", text: "No due date, so it can't be flagged as late" });
  if (s === "draft") facts.push({ tone: "alert", text: "The client hasn't been sent this yet" });
  else if (inv.sent_at) facts.push({ tone: "ok", text: `Sent ${inSentence(dayText(inv.sent_at, today))}` });
  if (s === "draft" && !inv.client_email && !inv.self_billed) facts.push({ tone: "none", text: "No email address is saved on it" });
  if (email && email.status !== "accepted" && email.status !== "cancelled") facts.push({ tone: email.status === "failed" || email.status === "review_required" ? "alert" : "none", text: EMAIL_STEP[email.status] ?? "The email is being handled" });
  return facts;
}
const EMAIL_STEP: Record<string, string> = {
  awaiting_pack: "An email is waiting for its files to finish", queued: "An email is waiting to go", sending: "An email is being sent now", retry_wait: "The email didn't go. It will be tried again",
  failed: "The last email failed", review_required: "It isn't clear if the last email went. Check before sending again",
};

/** What stops this job being invoiced, in plain words. Null when nothing does. */
export function holdUp(job: EligibleJob): string | null {
  const r = job.readiness;
  if (r?.alreadyInvoiced) return "Already invoiced";
  if (r?.ready) return null;
  switch (r?.blockers[0]?.code) {
    case "missing_price": return "No price";
    case "missing_client": return "No client on the job";
    case "missing_billing_contact": return "No email or phone to bill";
    case "evidence_red_or_critical": return "Photos or signatures are missing";
    case "pod_not_reviewed": return "POD not reviewed";
    case "wrong_status": return "Not marked as finished";
    case "missing_receipts": return "Receipts are missing";
    case "abort_not_confirmed": return "The abort isn't confirmed";
    case "abort_fee_rejected": return "The abort fee was turned down";
    case "abort_fee_not_approved": return "The abort fee isn't approved yet";
    case "abort_fee_nil": return "The abort was approved at £0";
    default: return "Something is stopping it";
  }
}
/** An admin can go ahead without the evidence. Nothing gets a missing price or an unapproved fee past. */
export const canOverride = (job: EligibleJob) => !job.readiness?.ready && !job.readiness?.alreadyInvoiced && job.status !== "aborted" && !(job.readiness?.blockers ?? []).some((b) => b.code === "missing_price");
export const billPrice = (job: EligibleJob): number | null => { const v = job.status === "aborted" ? job.abort_fee : job.total_price; return v != null && Number(v) > 0 ? Number(v) : null; };
export const finishedOn = (job: EligibleJob) => job.completed_at ?? job.abort_confirmed_at ?? null;
export const routeOf = (job: EligibleJob) => { const a = job.pickup_city || job.pickup_postcode; const b = job.delivery_city || job.delivery_postcode; return a && b ? `${a} to ${b}` : a || b || "Route not recorded"; };

/** What has to be put right before it can be saved. A line with no price is unknown, never free. */
export function invoiceGaps(name: string, lines: { description: string; quantity: number; unitPrice: number }[]): string[] {
  const gaps: string[] = [];
  if (!name.trim()) gaps.push("Say who the invoice is for");
  const blank = lines.filter((l) => !l.description.trim()).length;
  const free = lines.filter((l) => !(l.unitPrice > 0)).length;
  if (blank) gaps.push(`${plural(blank, "line")} ${blank === 1 ? "has" : "have"} no description`);
  if (free) gaps.push(`${plural(free, "line")} ${free === 1 ? "has" : "have"} no price`);
  return gaps;
}
