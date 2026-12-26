/** What the desktop invoicing pages say about money: every state an invoice or a held-up job can be in, and nothing unknown called zero. */
import { describe, expect, it } from "vitest";
import { amountText, billedTo, billPrice, canOverride, daysLate, findInvoices, finishedOn, holdUp, invoiceFacts, invoicesHeadline, routeOf, statusOf, sumBill } from "@/features/control/desktop/invoices/invoices";
import type { InvoiceRecord } from "@/features/invoicing/hooks/useInvoices";
import type { EligibleJob } from "@/features/invoicing/hooks/useInvoicePrepData";
import type { InvoiceEmailRequest } from "@/features/invoicing/api/invoiceEmailQueue";

const TODAY = "2026-11-20";
const inv = (over: Partial<InvoiceRecord> = {}) => ({ id: "i", invoice_number: "INV-1", client_name: "Pat Example", client_company: "Demo Motors", client_email: "a@example.com", issue_date: "2026-11-01", due_date: "2026-12-01", status: "sent", total: 100, line_items: [], created_at: "2026-11-01T09:00:00Z", document_type: "invoice", ...over }) as InvoiceRecord;
const job = (over: Record<string, unknown> = {}) => ({ id: "j", status: "completed", total_price: 100, ...over }) as unknown as EligibleJob;
const stopped = (code: string, over = {}) => job({ readiness: { ready: false, blockers: [{ code, message: "" }], warnings: [], alreadyInvoiced: false }, ...over });
const facts = (over: Partial<InvoiceRecord>, email?: string) => invoiceFacts(inv(over), TODAY, email ? ({ status: email } as InvoiceEmailRequest) : null).map((f) => f.text);
const nothing = { clients: [], selfBilled: [], unlinked: 0 };

describe("amounts", () => {
  it("shows a total that isn't recorded as not known, never as £0", () => {
    expect(amountText(inv({ total: null }))).toBe("Not known");
    expect(amountText(inv({ total: 0 }))).toBe("£0.00");
    expect(amountText(inv({ total: 1234.5 }))).toBe("£1,234.50");
    expect(amountText(inv({ total: -45 }))).toBe("-£45.00");
  });
  it("only bills a price above zero, and an abort only at its approved fee", () => {
    expect(billPrice(job())).toBe(100);
    expect(billPrice(job({ total_price: null }))).toBeNull();
    expect(billPrice(job({ total_price: 0 }))).toBeNull();
    expect(billPrice(job({ status: "aborted", total_price: 250, abort_fee: 40 }))).toBe(40);
    expect(billPrice(job({ status: "aborted", total_price: 250, abort_fee: null }))).toBeNull();
  });
  it("adds clients up to the penny and keeps the unpriced jobs apart", () => {
    expect(sumBill([{ clientId: "a", jobs: 1, value: 0.1, unpriced: 0 }, { clientId: "b", jobs: 2, value: 0.2, unpriced: 1 }])).toEqual({ jobs: 3, value: 0.3, unpriced: 1 });
  });
});

describe("where an invoice stands", () => {
  it.each([
    [{ due_date: "2026-11-19" }, "overdue", "1 day late"],
    [{ due_date: "2026-11-01" }, "overdue", "19 days late"],
    [{ due_date: TODAY }, "sent", "Due today"],
    [{ due_date: "2026-11-21" }, "sent", "Due tomorrow"],
    [{ status: "draft", due_date: "2020-01-01" }, "draft", "Not sent"],
    [{ status: "paid", due_date: "2020-01-01" }, "paid", "Paid"],
    [{ status: "cancelled" }, "cancelled", "Cancelled"],
    [{ document_type: "credit_note" as const, due_date: "2020-01-01" }, "credit", "Credit note"],
  ])("%o is %s", (over, key, text) => {
    expect(statusOf(inv(over as Partial<InvoiceRecord>), TODAY)).toMatchObject({ key, text });
  });
  it("counts days late by date, and none without a due date", () => {
    expect(daysLate({ due_date: "2026-10-20" }, "2026-10-30")).toBe(10);
    expect(daysLate({ due_date: null }, TODAY)).toBe(0);
  });
  it("names who was billed", () => {
    expect(billedTo({ client_company: " ", client_name: "Pat" })).toBe("Pat");
    expect(billedTo({ client_company: null, client_name: null } as unknown as InvoiceRecord)).toBe("No client name");
  });
  it("finds invoices by status and by number, client or their reference", () => {
    const rows = [inv({ id: "late", due_date: "2026-11-01" }), inv({ id: "paid", status: "paid" }), inv({ id: "po", client_ref: "PO-77" }), inv({ id: "credit", document_type: "credit_note" })];
    const ids = (...a: [Parameters<typeof findInvoices>[1], string]) => findInvoices(rows, ...a, TODAY).map((r) => r.id);
    expect(ids("overdue", "")).toEqual(["late"]);
    expect(ids("unpaid", "")).toEqual(["late", "po"]);
    expect(ids("credit", "")).toEqual(["credit"]);
    expect(ids("all", "po-77")).toEqual(["po"]);
  });
});

describe("the facts beside an invoice", () => {
  it("explains cancelled invoices and credit notes in one line", () => {
    expect(facts({ status: "cancelled", cancel_reason: "Wrong price" })).toEqual(["Cancelled: Wrong price"]);
    expect(facts({ status: "cancelled" })).toEqual(["Cancelled, with no reason saved"]);
    expect(facts({ document_type: "credit_note" })).toEqual(["It takes an earlier invoice off what the client owes"]);
  });
  it("says when it was paid, or that no date was saved", () => {
    expect(facts({ status: "paid", paid_at: "2026-11-19" })).toEqual(["Paid yesterday"]);
    expect(facts({ status: "paid", paid_at: null, self_billed: true })).toEqual(["This is the client's own invoice, saved as paid", "Paid, with no date saved"]);
  });
  it("says what is late, what is due and when it went", () => {
    expect(facts({ due_date: "2026-11-19", sent_at: "2026-11-20" })).toEqual(["Payment was due yesterday", "Sent today"]);
    expect(facts({ due_date: "2026-11-21" })).toEqual(["Payment is due tomorrow"]);
  });
  it("warns when a draft has nowhere to go", () => {
    expect(facts({ status: "draft", client_email: null })).toEqual(["The client hasn't been sent this yet", "No email address is saved on it"]);
  });
  it.each([
    ["failed", "The last email failed"], ["review_required", "It isn't clear if the last email went. Check before sending again"],
    ["queued", "An email is waiting to go"], ["something_new", "The email is being handled"],
  ])("says where a %s email got to", (status, text) => expect(facts({}, status)).toContain(text));
  it.each(["accepted", "cancelled"])("says nothing about an %s email", (status) => expect(facts({}, status)).toEqual(facts({})));
});

describe("the headline on the invoices page", () => {
  const draft = inv({ status: "draft" }), late = inv({ due_date: "2026-11-01" });
  const bill = (value: number, jobs: number, unpriced: number) => ({ ...nothing, clients: [{ clientId: "c", jobs, value, unpriced }] });
  it("asks for prices when nothing waiting has one", () => {
    expect(invoicesHeadline(bill(0, 1, 1), [], TODAY).title).toBe("One finished job needs a price before invoicing.");
    expect(invoicesHeadline(bill(0, 3, 3), [draft], TODAY)).toEqual({ title: "Three finished jobs need a price before invoicing.", detail: "3 finished jobs for 1 client. One draft hasn't been sent." });
  });
  it("leads with late invoices, then drafts, once finished work is billed", () => {
    expect(invoicesHeadline(nothing, [late, late, draft], TODAY)).toEqual({ title: "Two invoices are late, £200.00 in all.", detail: "No finished work is waiting to be invoiced. One draft hasn't been sent." });
    expect(invoicesHeadline(nothing, [draft, draft], TODAY).title).toBe("Two drafts haven't been sent.");
  });
  it("doesn't say finished work is clear when it couldn't be read", () => {
    expect(invoicesHeadline(null, [late], TODAY).detail).not.toMatch(/No finished work/);
    expect(invoicesHeadline(null, [draft], TODAY).detail).toBe("");
  });
  it("still mentions clients who owe their own invoice when all else is clear", () => {
    const theirs = [{ clientId: "m", jobs: 1, value: 50, unpriced: 0 }];
    expect(invoicesHeadline({ ...nothing, selfBilled: theirs }, [], TODAY)).toEqual({ title: "Every finished job is invoiced.", detail: "One client still has to send you their own invoice. Invoices will show here once you raise one." });
  });
});

describe("what stops a job being billed", () => {
  it.each([
    ["missing_price", "No price"], ["missing_client", "No client on the job"], ["missing_billing_contact", "No email or phone to bill"],
    ["evidence_red_or_critical", "Photos or signatures are missing"], ["pod_not_reviewed", "POD not reviewed"], ["wrong_status", "Not marked as finished"],
    ["missing_receipts", "Receipts are missing"], ["abort_not_confirmed", "The abort isn't confirmed"], ["abort_fee_rejected", "The abort fee was turned down"],
    ["abort_fee_not_approved", "The abort fee isn't approved yet"], ["abort_fee_nil", "The abort was approved at £0"], ["a_newer_check", "Something is stopping it"],
  ])("%s", (code, text) => expect(holdUp(stopped(code))).toBe(text));
  it("never treats a job that wasn't checked as ready", () => expect(holdUp(job())).toBe("Something is stopping it"));
  it("never lets an invoiced job through twice", () => {
    const done = job({ readiness: { ready: false, blockers: [], alreadyInvoiced: true } });
    expect(holdUp(done)).toBe("Already invoiced");
    expect(canOverride(done)).toBe(false);
  });
  it("finds a missing price even when it isn't the first problem", () => {
    expect(canOverride(job({ readiness: { ready: false, alreadyInvoiced: false, blockers: [{ code: "pod_not_reviewed" }, { code: "missing_price" }] } }))).toBe(false);
  });
  it("gives the finish date and route it has", () => {
    expect(finishedOn(job({ completed_at: null, abort_confirmed_at: "2026-11-02" }))).toBe("2026-11-02");
    expect(finishedOn(job())).toBeNull();
    expect(routeOf(job({ pickup_city: "Leeds", delivery_postcode: "HU1 1AA" }))).toBe("Leeds to HU1 1AA");
    expect(routeOf(job({ delivery_city: "Hull" }))).toBe("Hull");
    expect(routeOf(job())).toBe("Route not recorded");
  });
});
