/** The desktop invoicing pages: nothing unknown is billed, and nothing is created or sent until asked. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { InvoiceRecord } from "@/features/invoicing/hooks/useInvoices";
import type { EligibleJob } from "@/features/invoicing/hooks/useInvoicePrepData";

const h = vi.hoisted(() => ({ jobs: { data: [] as unknown[] | undefined, isError: false }, exp: { data: [] as unknown[] | undefined, isError: false, isLoading: false }, inv: { data: [] as unknown[] | undefined, isError: false }, ready: { data: undefined as unknown, isError: false }, create: vi.fn(), record: vi.fn(), vat: false, settingsFail: false, actions: {} as Record<string, ReturnType<typeof vi.fn>> }));
vi.mock("@/integrations/supabase/client", () => import("./helpers/deskDb"));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ isAdmin: true, isSuperAdmin: false, user: { id: "me" } }) }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => true }));
vi.mock("@/features/invoicing/hooks/useInvoicePrepData", () => ({ useEligibleJobs: (c: unknown) => ({ ...h.jobs, data: c ? h.jobs.data : [], isLoading: false, error: h.jobs.isError ? new Error("offline") : null, refetch: vi.fn() }) }));
vi.mock("@/features/invoicing/hooks/useInvoices", async (real) => ({ ...(await real<object>()), useInvoices: () => ({ ...h.inv, isLoading: false, refetch: vi.fn() }) }));
vi.mock("@/features/invoicing/hooks/useReadyToBill", () => ({ useReadyToBill: () => ({ ...h.ready, isLoading: false, refetch: vi.fn() }) }));
vi.mock("@/features/invoicing/hooks/useCreateInvoice", () => ({ useCreateInvoice: () => ({ mutateAsync: h.create, isPending: false }) }));
vi.mock("@/features/invoicing/hooks/useInvoiceSettings", () => ({ useOrgInvoiceSettings: () => ({ data: h.settingsFail ? undefined : { orgId: "o1", vatRegistered: h.vat }, isLoading: false, isError: h.settingsFail, refetch: vi.fn() }), useBillableExpenses: () => ({ ...h.exp, refetch: vi.fn() }) }));
vi.mock("@/features/invoicing/hooks/useInvoiceActions", () => ({ useInvoiceActions: () => ({ actions: h.actions, isBusy: () => false, busy: null, dialogs: null }) }));
vi.mock("@/features/invoicing/api/packPreparation", () => ({ startPackInBackground: vi.fn(), usePackState: () => undefined }));
vi.mock("@/features/invoicing/api/selfBilledInvoice", async (real) => ({ ...(await real<object>()), recordSelfBilledInvoice: h.record }));
vi.mock("@/hooks/useClients", () => ({ useClients: () => ({ data: [{ id: "c1", name: "Demo Motors", company: "Demo Motors", billing_email: "a@example.com", address: "1 Road", payment_terms: "Net 30", is_active: true }, { id: "c2", name: "Movers", company: "Movers", billing_method: "self_billed", is_active: true }], isError: false, refetch: vi.fn() }) }));

import { InvoiceDesk, NewInvoice } from "@/features/control/desktop/invoices";
import { byInvoiceNeed, canOverride, holdUp, invoiceFacts, invoicesHeadline, statusOf } from "@/features/control/desktop/invoices/invoices";
import { invoiceGaps } from "@/features/invoicing/lib/invoiceMath";
import { db } from "./helpers/deskDb";
import { address, openDesk } from "./helpers/openDesk";

const TODAY = "2026-11-20";
const inv = (id: string, over: Partial<InvoiceRecord> = {}) => ({ id, invoice_number: id, client_name: "Demo Motors", client_company: null, client_email: "a@example.com", issue_date: "2026-11-01", due_date: "2099-01-01", status: "sent", total: 100, line_items: [], created_at: "2026-11-01T09:00:00Z", document_type: "invoice", ...over }) as InvoiceRecord;
const blocked = (code: string) => ({ ready: false, primaryReason: "", blockers: [{ code, message: "" }], warnings: [], alreadyInvoiced: false, evidenceLevel: "red" });
const good = { ready: true, primaryReason: "", blockers: [], warnings: [], alreadyInvoiced: false, evidenceLevel: "green" };
const job = (id: string, over = {}) => ({ id, external_job_number: `AX-${id}`, vehicle_reg: `${id} AAA`, vehicle_make: "", vehicle_model: "", job_date: "2026-11-18", completed_at: "2026-11-18T10:00:00Z", total_price: 100, status: "completed", client_id: "c1", pickup_city: "Leeds", delivery_city: "Hull", readiness: good, ...over }) as unknown as EligibleJob;
const late = inv("L", { due_date: "2020-01-01" });

describe("what each invoice needs", () => {
  it("puts late first, then drafts, then what is due next, and finished ones last", () => {
    const rows = [inv("P", { status: "paid" }), inv("S2", { due_date: "2027-02-01" }), inv("S1", { due_date: "2026-12-01" }), inv("D", { status: "draft" }), inv("X", { status: "cancelled" }), late, inv("C", { document_type: "credit_note" })];
    expect([...rows].sort(byInvoiceNeed(TODAY)).map((r) => r.id)).toEqual(["L", "D", "S1", "S2", "P", "C", "X"]);
    expect(statusOf(inv("N", { due_date: null }), TODAY).text).toBe("Sent, no due date");
    expect(invoiceFacts(inv("N", { due_date: null }), TODAY)[0].text).toBe("No due date, so it can't be flagged as late");
  });
  it("only says everything is invoiced when both halves were read", () => {
    const none = { clients: [], selfBilled: [], unlinked: 0 };
    expect(invoicesHeadline(none, [inv("P", { status: "paid" })], TODAY).title).toBe("Every finished job is invoiced.");
    expect(invoicesHeadline(null, [], TODAY).title).toBe("Invoices");
    expect(invoicesHeadline(none, null, TODAY).title).toBe("Invoices");
    expect(invoicesHeadline({ ...none, clients: [{ clientId: "c1", jobs: 2, value: 90, unpriced: 1 }] }, [late], TODAY)).toEqual({ title: "£90.00 is ready to invoice.", detail: "2 finished jobs for 1 client. One job has no price and isn't counted. One invoice is late, £100.00 in all." });
  });
  it("never lets a missing price or an abort fee be waved through", () => {
    expect(holdUp(job("A"))).toBeNull();
    expect(canOverride(job("A", { readiness: blocked("evidence_red_or_critical") }))).toBe(true);
    expect(canOverride(job("A", { readiness: blocked("missing_price") }))).toBe(false);
    expect(canOverride(job("A", { status: "aborted", readiness: blocked("abort_fee_not_approved") }))).toBe(false);
    expect(invoiceGaps(" ", [{ description: "Move", quantity: 1, unitPrice: 0 }])).toEqual(["Say who the invoice is for", "1 line has no price"]);
  });
});

const open = (path = "/control/invoice-prep") => openDesk(path, { "/control/invoice-prep": <InvoiceDesk />, "/invoice/new/:jobId": <NewInvoice />, "/invoice/new": <NewInvoice /> });
const panel = () => within(screen.getByRole("complementary"));
beforeEach(() => {
  db.reset(); sessionStorage.clear(); h.vat = false; h.settingsFail = false; h.record.mockReset().mockResolvedValue("new");
  h.jobs = { data: [job("A"), job("B", { total_price: null, readiness: blocked("missing_price") }), job("E", { readiness: blocked("evidence_red_or_critical") })], isError: false };
  h.exp = { data: [{ id: "x1", job_id: "A", category: "Fuel", label: null, supplier: null, date: "2026-11-18", amount: 20, vat_amount: null, receipts: [] }], isError: false, isLoading: false };
  h.inv = { data: [late, inv("D", { status: "draft" })], isError: false };
  h.ready = { data: { clients: [{ clientId: "c1", jobs: 2, value: 100, unpriced: 1 }], selfBilled: [{ clientId: "c2", jobs: 1, value: 50, unpriced: 0 }], unlinked: 2 }, isError: false };
  h.create.mockReset().mockResolvedValue({ invoiceId: "n1", invoiceNumber: "INV-9", issueDate: TODAY, dueDate: null, paymentTerms: null, jobCount: 1, draft: { lineItems: [], expenseLines: [], subtotal: 120, expensesTotal: 20, vatRate: 0, vatAmount: 0, total: 120 } });
  h.actions = Object.fromEntries(["email", "markSent", "recordPayment", "downloadPdf", "cancel"].map((k) => [k, vi.fn()]));
});

describe("the desktop invoicing pages", () => {
  it("opens on the work to invoice, and Prepare invoice opens that client", async () => {
    open();
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("£100.00 is ready to invoice.");
    expect(screen.getByText(/2 finished jobs have no client/)).toBeInTheDocument();
    fireEvent.click(panel().getByRole("button", { name: "Prepare invoice" }));
    await waitFor(() => expect(address()).toBe("/control/invoice-prep?clientId=c1"));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Invoice Demo Motors");
  });
  it("offers the right step for a late invoice and sends nothing by itself", async () => {
    open("/control/invoice-prep?show=overdue");
    fireEvent.click(await screen.findByRole("button", { name: /^L, Demo Motors/ }));
    expect(panel().getByText("Ask when it will be paid")).toBeInTheDocument();
    expect(h.actions.email).not.toHaveBeenCalled();
    fireEvent.click(panel().getByRole("button", { name: "It's been paid" }));
    expect(h.actions.recordPayment).toHaveBeenCalledWith(expect.objectContaining({ id: "L" }));
  });
  it("ticks only what can be billed and creates the invoice once", async () => {
    open("/control/invoice-prep?clientId=c1");
    fireEvent.click(await screen.findByRole("button", { name: "Tick it" }));
    expect(screen.getByLabelText("Put B AAA, AX-B on the invoice")).toBeDisabled();
    expect(screen.getByRole("link", { name: "Set the price" })).toHaveAttribute("href", expect.stringContaining("/jobs/B/edit"));
    expect(panel().getByRole("heading", { name: "£120.00 for 1 job" })).toBeInTheDocument();
    expect(screen.getByText(/1 ticked expense has no receipt/)).toBeInTheDocument();
    fireEvent.click(panel().getByRole("button", { name: "Create draft" }));
    expect(await panel().findByRole("heading", { name: "Invoice INV-9 is ready" })).toBeInTheDocument();
    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.create.mock.calls[0][0]).toMatchObject({ jobs: [{ id: "A" }], expenses: [{ id: "x1" }], orgId: "o1" });
    expect(h.actions.email).not.toHaveBeenCalled();
  });
  it("asks before letting a job through without its evidence", async () => {
    open("/control/invoice-prep?clientId=c1");
    fireEvent.click(await screen.findByRole("button", { name: "Invoice E AAA anyway" }));
    expect(screen.getByLabelText("Put E AAA, AX-E on the invoice")).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Allow it" }));
    await waitFor(() => expect(screen.getByLabelText("Put E AAA, AX-E on the invoice")).toBeEnabled());
  });
  it("won't create an invoice while the expenses couldn't be read", async () => {
    h.exp = { data: undefined, isError: true, isLoading: false };
    open("/control/invoice-prep?clientId=c1");
    fireEvent.click(await screen.findByRole("button", { name: "Tick it" }));
    expect(panel().getByText("Not known")).toBeInTheDocument();
    expect(panel().getByRole("button", { name: "Create draft" })).toBeDisabled();
  });
  it("records a self-billing client's invoice instead of raising one", async () => {
    h.jobs = { data: [job("A", { client_id: "c2" })], isError: false };
    open("/control/invoice-prep?clientId=c2");
    fireEvent.click(await screen.findByLabelText("Put A AAA, AX-A on the invoice"));
    expect(screen.queryByRole("button", { name: "Create draft" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Record it as paid" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Attach their invoice PDF.");
    expect(db.writes).toEqual([]);
  });
  it("says when a client can't be invoiced and when lists fail", async () => {
    const first = open("/control/invoice-prep?clientId=gone");
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent("This client can't be invoiced.");
    first.unmount();
    h.inv = { data: undefined, isError: true }; h.ready = { data: undefined, isError: true };
    open();
    expect(await screen.findByText(/Unable to load invoices/)).toBeInTheDocument();
    expect(screen.queryByText(/Every finished job/)).toBeNull();
  });
  it("saves a hand-written invoice as a draft only once every line has a price", async () => {
    db.tables = { user_profiles: [{ auth_user_id: "me", org_id: "o1" }] };
    db.rpc.mockResolvedValue({ data: "INV-7", error: null });
    open("/invoice/new");
    fireEvent.change(await screen.findByLabelText("Name *"), { target: { value: "Pat" } });
    fireEvent.change(screen.getByLabelText("Line 1 description"), { target: { value: "Storage" } });
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Line 1 price each"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByRole("heading", { level: 1 })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Invoice INV-7 is saved as a draft."));
    expect(db.writes).toMatchObject([{ table: "invoices", op: "insert", row: { status: "draft", total: 45, vat_amount: 0 } }]);
  });
});

describe("the invoices list", () => {
  it("shows an unknown total as not known, and finds an invoice by the client's reference", async () => {
    h.inv = { data: [inv("A1", { total: null }), inv("B2", { client_ref: "PO-77" })], isError: false };
    open();
    expect(await screen.findByRole("button", { name: "A1, Demo Motors, Not known" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Find an invoice"), { target: { value: "po-77" } });
    expect(await screen.findByRole("heading", { name: "1 invoice" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^A1/ })).toBeNull();
    fireEvent.change(screen.getByLabelText("Find an invoice"), { target: { value: "zzz" } });
    expect(await screen.findByText("No invoice matches “zzz”.")).toBeInTheDocument();
  });
  it("shows sixty at a time and says when older ones aren't listed", async () => {
    h.inv = { data: Array.from({ length: 200 }, (_, i) => inv(`N${i}`, { status: "paid" })), isError: false };
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Show all 200" }));
    expect(screen.getByText("These are the 200 newest invoices.")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /^N\d+, Demo Motors/ })).toHaveLength(200);
  });
  it("sends a client with no prices to the jobs, and a self-billing one to record theirs", async () => {
    h.ready = { data: { clients: [{ clientId: "c1", jobs: 1, value: 0, unpriced: 1 }], selfBilled: [{ clientId: "c2", jobs: 1, value: 50, unpriced: 0 }], unlinked: 1 }, isError: false };
    open();
    expect(await panel().findByText("It has no price")).toBeInTheDocument();
    expect(panel().getByRole("button", { name: "See the jobs" })).toBeInTheDocument();
    expect(screen.getByText(/1 finished job has no client/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Movers, 1 job to invoice/ }));
    expect(panel().getByText("Waiting for Movers to invoice")).toBeInTheDocument();
    fireEvent.click(panel().getByRole("button", { name: "Record their invoice" }));
    await waitFor(() => expect(address()).toBe("/control/invoice-prep?clientId=c2"));
  });
  it("says an archived client can't be invoiced from here", async () => {
    h.ready = { data: { clients: [{ clientId: "gone", jobs: 2, value: 90, unpriced: 0 }], selfBilled: [], unlinked: 0 }, isError: false };
    open();
    expect(await panel().findByText("£90.00 to invoice An archived client")).toBeInTheDocument();
    expect(panel().queryByRole("button", { name: "Prepare invoice" })).toBeNull();
  });
  it("invoices a cancelled invoice's jobs again on the client's page, without creating anything", async () => {
    h.inv = { data: [inv("X", { status: "cancelled", client_id: "c1" })], isError: false };
    db.tables = { invoice_items: [{ invoice_id: "X", job_id: "A" }, { invoice_id: "X", job_id: "B" }], invoices: [{ id: "X", job_id: null }] };
    open();
    window.scrollTo = vi.fn();
    fireEvent.click(await screen.findByRole("button", { name: /^X, Demo Motors/ }));
    fireEvent.click(panel().getByRole("button", { name: "Start a new invoice" }));
    await waitFor(() => expect(address()).toBe("/control/invoice-prep?clientId=c1"));
    expect(await screen.findByLabelText("Put A AAA, AX-A on the invoice")).toBeChecked();
    expect(screen.getByLabelText("Put B AAA, AX-B on the invoice")).not.toBeChecked();
    expect(h.create).not.toHaveBeenCalled();
  });
  it("shows corrections to review, and withdraws one only when asked twice", async () => {
    db.tables = { invoice_correction_requests: [{ id: "q1", invoice_id: "D", invoice_number: "D", reason: "Wrong price", status: "pending", abort_id: null, job_id: null, revised_fee: 40 }], invoices: [inv("D", { status: "sent" }) as unknown as Record<string, unknown>] };
    open();
    expect(await screen.findByRole("heading", { name: "1 correction to review" })).toBeInTheDocument();
    expect(screen.getByText("They asked for £40.00 instead")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Review invoice" }));
    await waitFor(() => expect(h.actions.cancel).toHaveBeenCalledWith(expect.objectContaining({ id: "D" }), "Wrong price"));
    fireEvent.click(screen.getByRole("button", { name: "Withdraw" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("D stays exactly as it is.");
    expect([db.writes, db.rpc.mock.calls]).toEqual([[], []]);
  });
});

describe("preparing one invoice", () => {
  const page = "/control/invoice-prep?clientId=c1";
  it("adds VAT when registered, and says which expenses have none recorded", async () => {
    h.vat = true;
    open(page);
    fireEvent.click(await screen.findByRole("button", { name: "Tick it" }));
    expect(panel().getByRole("heading", { name: "£144.00 for 1 job" })).toBeInTheDocument();
    expect(panel().getByText("VAT at 20%")).toBeInTheDocument();
    expect(screen.getByText(/1 ticked expense has no VAT recorded/)).toBeInTheDocument();
  });
  it("ticks a whole kind of expense, or one at a time, and the total follows", async () => {
    const cost = (id: string, category: string, amount: number) => ({ id, job_id: "A", category, label: null, supplier: "Shop", date: "2026-11-18", amount, vat_amount: null, receipts: [{ url: "r" }] });
    h.exp = { data: [cost("f", "Fuel", 20), cost("t1", "Tolls", 5), cost("t2", "Tolls", 7)], isError: false, isLoading: false };
    open(page);
    fireEvent.click(await screen.findByRole("button", { name: "Tick it" }));
    fireEvent.click(screen.getByRole("button", { name: "Tolls 0 of 2" }));
    expect(panel().getByRole("heading", { name: "£132.00 for 1 job" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: /^Fuel/ }));
    expect(panel().getByRole("heading", { name: "£112.00 for 1 job" })).toBeInTheDocument();
  });
  it("creates nothing while the business settings can't be read", async () => {
    h.settingsFail = true;
    open(page);
    fireEvent.click(await screen.findByRole("button", { name: "Tick it" }));
    expect(panel().getByText("Your VAT setting couldn't be read, so nothing can be created")).toBeInTheDocument();
    expect(panel().getByRole("button", { name: "Create and email" })).toBeDisabled();
  });
  it("takes an allowed job off again when that is undone", async () => {
    open(page);
    fireEvent.click(await screen.findByRole("button", { name: "Invoice E AAA anyway" }));
    fireEvent.click(screen.getByRole("button", { name: "Allow it" }));
    const box = await screen.findByLabelText("Put E AAA, AX-E on the invoice");
    await waitFor(() => expect(box).toBeEnabled());
    fireEvent.click(box);
    expect(panel().getByText("1 job isn't ready, but you allowed it")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Leave E AAA off after all" }));
    expect(box).not.toBeChecked();
    expect(box).toBeDisabled();
  });
  it("keeps invoiced jobs out of the way until asked, and never lets one be ticked", async () => {
    h.jobs = { data: [job("Z", { readiness: { ...good, ready: false, alreadyInvoiced: true } })], isError: false };
    open(page);
    expect(await screen.findByText("Everything for this client is already invoiced.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show 1 job already invoiced" }));
    expect(screen.getByLabelText("Put Z AAA, AX-Z on the invoice")).toBeDisabled();
    expect(screen.queryByRole("button", { name: /anyway/ })).toBeNull();
  });
  it("offers to try again when the jobs couldn't be read, without calling it nothing", async () => {
    h.jobs = { data: undefined, isError: true };
    open(page);
    expect(await screen.findByText(/Unable to load this client's jobs/)).toBeInTheDocument();
    expect(screen.queryByText(/no finished jobs/i)).toBeNull();
  });
  it("records a client's own paid invoice against the ticked jobs", async () => {
    h.jobs = { data: [job("A", { client_id: "c2" }), job("B", { client_id: "c2", total_price: null })], isError: false };
    open("/control/invoice-prep?clientId=c2");
    fireEvent.click(await screen.findByLabelText("Every job that's ready"));
    const paid = (reg: string, v: string) => fireEvent.change(screen.getByLabelText(new RegExp(`Amount they paid for ${reg}`)), { target: { value: v } });
    paid("A", "90"); paid("B", "30");
    expect(screen.getByText(/This is/)).toHaveTextContent("This is £20.00 more than your prices for these jobs (£100.00), and 1 job has no price");
    fireEvent.change(screen.getByLabelText("Their invoice number *"), { target: { value: "MV-1" } });
    fireEvent.change(document.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "theirs.pdf", { type: "application/pdf" })] } });
    fireEvent.click(screen.getByRole("button", { name: "Record it as paid" }));
    await waitFor(() => expect(h.record).toHaveBeenCalledWith(expect.objectContaining({ clientId: "c2", invoiceNumber: "MV-1", lines: [{ jobId: "A", amount: 90 }, { jobId: "B", amount: 30 }] })));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Record it as paid" })).toBeNull());
    expect(h.create).not.toHaveBeenCalled();
  });
});

describe("an invoice for one job follows the client's rules", () => {
  const row = { id: "j1", status: "completed", vehicle_reg: "AB12 CDE", vehicle_make: "Ford", vehicle_model: "Focus", client_id: "c9" };
  const start = (rules: Record<string, unknown>) => {
    db.tables = { user_profiles: [{ auth_user_id: "me", org_id: "o1" }], jobs: [row], job_pricing: [{ job_id: "j1", total_price: 100 }], clients: [{ id: "c9", name: "Pat", email: "p@example.com", ...rules }], expenses: [{ id: "f", job_id: "j1", is_hidden: false, billable_on_pod: true, category: "Fuel", amount: 30 }] };
    db.rpc.mockResolvedValue({ data: "INV-8", error: null });
    open("/invoice/new/j1");
  };
  it("points to recording theirs when they invoice themselves", async () => {
    start({ billing_method: "self_billed" });
    expect(await screen.findByText("This client sends you their own invoice, so record theirs instead")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Open their invoice page" })).toHaveAttribute("href", "/control/invoice-prep?clientId=c9");
  });
  it("asks for the PO, leaves included fuel off, then saves both ways right", async () => {
    start({ po_required: true, fuel_policy: "included" });
    expect(await screen.findByText("Fuel is left off, because it's included in this client's price")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Their PO or reference *"), { target: { value: "PO-7" } });
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(db.writes).toMatchObject([{ table: "invoices", row: { client_ref: "PO-7", total: 100 } }]));
  });
});
