/** One invoice written by hand, and recording a client's own invoice: the first figures, what blocks saving, and exactly what is saved. */
import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "@/lib/clientApi";
import type { Job } from "@/lib/types";
import type { EligibleJob } from "@/features/invoicing/hooks/useInvoicePrepData";

const h = vi.hoisted(() => ({ toast: vi.fn(), settings: { orgId: "o1", vatRegistered: false }, taken: vi.fn(), aborts: vi.fn(), download: vi.fn(), record: vi.fn(), refused: null as unknown }));
vi.mock("@/integrations/supabase/client", async () => {
  const desk = await import("./helpers/deskDb");
  // The database's own refusal of an invoice, which the shared stand-in can't give.
  return { ...desk, supabase: { ...desk.supabase, from: (t: string) => (t === "invoices" && h.refused ? { insert: async () => ({ error: h.refused }) } : desk.supabase.from(t)) } };
});
vi.mock("@/hooks/use-toast", () => ({ toast: h.toast }));
vi.mock("@/lib/orgHelper", () => ({ getOrgId: async () => "o1" }));
vi.mock("@/lib/jobPricingApi", () => ({ withPricingOne: async (j: unknown) => j }));
vi.mock("@/lib/invoicePdf", () => ({ downloadInvoicePdf: h.download }));
vi.mock("@/features/invoicing/api/createInvoice", async (real) => ({ ...(await real<object>()), findAlreadyInvoicedJobs: h.taken }));
vi.mock("@/features/abort/api/abortApi", () => ({ getCurrentAbortsForJobs: h.aborts }));
vi.mock("@/features/invoicing/hooks/useInvoiceSettings", () => ({ useOrgInvoiceSettings: () => ({ data: h.settings }) }));
vi.mock("@/features/invoicing/api/selfBilledInvoice", async (real) => ({ ...(await real<object>()), recordSelfBilledInvoice: h.record }));

import { billTo, useSingleInvoice } from "@/features/invoicing/hooks/useSingleInvoice";
import { expectedAmount, todayIso, useRecordSelfBill } from "@/features/invoicing/hooks/useRecordSelfBill";
import { db } from "./helpers/deskDb";

const JOB = { id: "j1", status: "completed", vehicle_reg: "AB12 CDE", vehicle_make: "Ford", vehicle_model: "Focus", pickup_city: "Leeds", delivery_city: "York", client_id: "c1", client_name: "Typed on the job", total_price: 150, external_job_number: "AX-1" };
const CLIENT = { id: "c1", name: "Pat", company: "Demo Motors", email: "pat@example.com", billing_email: "bills@example.com", address: "1 Road,\nLeeds", payment_terms: "net 14" };
const said = () => h.toast.mock.calls.map(([t]) => (t as { title: string }).title);
const saved = () => db.writes.map((w) => w.row as Record<string, unknown>);
const row = (over = {}) => { db.tables.jobs = [{ ...JOB, ...over }]; };

beforeEach(() => {
  vi.clearAllMocks(); db.reset(); h.refused = null; h.settings = { orgId: "o1", vatRegistered: false };
  db.tables = { jobs: [JOB], clients: [CLIENT], expenses: [] };
  db.rpc.mockResolvedValue({ data: "INV-7", error: null });
  h.taken.mockResolvedValue(new Set()); h.aborts.mockResolvedValue(new Map()); h.record.mockResolvedValue("new"); h.download.mockResolvedValue(undefined);
});

async function single(jobId: string | undefined = "j1") {
  const { result } = renderHook(() => useSingleInvoice(jobId));
  await waitFor(() => expect(result.current.loading).toBe(false));
  return () => result.current;
}

describe("an invoice for one job", () => {
  it("bills the job's client at their billing address and terms", async () => {
    const f = await single();
    expect(f()).toMatchObject({ clientId: "c1", clientName: "Pat", clientEmail: "bills@example.com", clientAddress: "1 Road, Leeds", paymentTerms: "Net 14", gaps: [] });
    expect(f().lineItems).toMatchObject([{ description: "Vehicle transportation - AB12 CDE (Ford Focus) - Leeds to York", quantity: 1, unitPrice: 150 }]);
    expect((Date.parse(f().dueDate) - Date.parse(f().issueDate)) / 86_400_000).toBe(14);
  });
  it("uses what was typed on a job with no client", () => {
    expect(billTo({ client_company: "Typed Ltd", client_email: "t@example.com" } as Job, null)).toEqual({ name: "Typed Ltd", company: "Typed Ltd", email: "t@example.com", address: "" });
    expect(billTo({} as Job, null)).toEqual({ name: "", company: "", email: "", address: "" });
  });
  it("adds only the expenses marked to charge, and saves the exact total as a draft", async () => {
    db.tables.expenses = [{ id: "x", job_id: "j1", is_hidden: false, billable_on_pod: true, category: "Tolls", label: "M6", amount: "8.90" }, { id: "y", job_id: "j1", is_hidden: false, billable_on_pod: false, category: "Fuel", amount: 50 }];
    const f = await single();
    await act(() => f().handleSave());
    expect(saved()).toEqual([expect.objectContaining({ org_id: "o1", job_id: "j1", client_id: "c1", invoice_number: "INV-7", status: "draft", subtotal: 158.9, vat_rate: 0, vat_amount: 0, total: 158.9 })]);
    expect((saved()[0].line_items as { description: string }[]).map((l) => l.description)).toContain("Tolls – M6");
    expect(said()).toEqual(["Invoice saved"]);
  });
  it("never invoices a client who sends their own", async () => {
    db.tables.clients = [{ ...CLIENT, billing_method: "self_billed", po_required: true }];
    const f = await single();
    expect(f()).toMatchObject({ selfBilled: true, poRequired: false, gaps: ["This client sends you their own invoice, so record theirs instead"] });
    await act(() => f().handleSave());
    expect(saved()).toEqual([]);
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it("leaves fuel off when it's in the client's price, and keeps everything else", async () => {
    const cost = (id: string, category: string, amount: number) => ({ id, job_id: "j1", is_hidden: false, billable_on_pod: true, category, label: null, amount });
    db.tables.expenses = [cost("x", "Fuel", 30), cost("y", "Tolls", 5)];
    const separate = await single();
    expect(separate()).toMatchObject({ fuelLeftOff: false, lineItems: [{ unitPrice: 150 }, { unitPrice: 30 }, { unitPrice: 5 }] });
    db.tables.clients = [{ ...CLIENT, fuel_policy: "included" }];
    const inside = await single();
    expect(inside().fuelLeftOff).toBe(true);
    await act(() => inside().handleSave());
    expect(saved()[0]).toMatchObject({ total: 155 });
  });
  it("needs the client's PO before saving, and puts it on the invoice", async () => {
    db.tables.clients = [{ ...CLIENT, po_required: true }];
    const f = await single();
    act(() => f().setClientRef("  "));
    await act(() => f().handleSave());
    expect(said()).toEqual(["Not ready to save yet"]);
    expect(saved()).toEqual([]);
    act(() => f().setClientRef(" PO-7 "));
    await act(() => f().handleSave());
    expect(saved()[0]).toMatchObject({ client_ref: "PO-7" });
    expect(f().savedInvoice?.clientRef).toBe("PO-7");
  });
  it("adds VAT only while registered, at the rate chosen", async () => {
    h.settings.vatRegistered = true;
    const f = await single();
    act(() => f().setVatRate(5));
    await act(() => f().handleSave());
    expect(saved()[0]).toMatchObject({ subtotal: 150, vat_rate: 5, vat_amount: 7.5, total: 157.5, vat_registered: true });
  });
  it("won't save a line with no price, or an invoice for nobody", async () => {
    row({ total_price: null });
    const f = await single();
    expect(f().gaps).toEqual(["1 line has no price"]);
    await act(() => f().handleSave());
    act(() => f().setClientName(" "));
    await act(() => f().handleSave());
    expect(said()).toEqual(["Not ready to save yet", "Client name is required"]);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(saved()).toEqual([]);
  });
  it("bills an abort at its approved fee and never at the job's price", async () => {
    row({ status: "aborted", total_price: 500 });
    h.aborts.mockResolvedValue(new Map([["j1", { finance_status: "approved", approved_amount: 40 }]]));
    const paid = await single();
    expect(paid().lineItems.map((l) => l.unitPrice)).toEqual([40]);
    h.aborts.mockResolvedValue(new Map([["j1", { finance_status: "pending", approved_amount: 40 }]]));
    const waiting = await single();
    expect(waiting().gaps).toEqual(["1 line has no price"]);
    expect(said()).toEqual(["Abort fee not approved"]);
  });
  it.each(["jobs", "clients", "expenses"])("can't be saved when the %s couldn't be read", async (table) => {
    db.fail.add(table);
    const f = await single();
    expect(f().loadError).toBe(true);
    await act(() => f().handleSave());
    expect(saved()).toEqual([]);
  });
  it("saves nothing for a job that already has an invoice", async () => {
    h.taken.mockResolvedValue(new Set(["j1"]));
    const f = await single();
    await act(() => f().handleSave());
    expect(said()).toEqual(["Already invoiced"]);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(f().saving).toBe(false);
  });
  it.each([
    [{ code: "23505", message: "duplicate key" }, "Already invoiced"], [{ message: "ABORT_AMOUNT_EXCEEDED" }, "Abort fee not approved"], [{ message: "ABORT_NOT_APPROVED" }, "Abort fee not approved"], [{ message: "timeout" }, "Save failed"],
  ])("explains it when the database refuses (%#), and can be tried again with the same number", async (refusal, title) => {
    h.refused = refusal;
    const f = await single();
    await act(() => f().handleSave());
    expect(said()).toEqual([title]);
    expect(f().savedInvoice).toBeNull();
    h.refused = null;
    await act(() => f().handleSave());
    expect(f().savedInvoice?.invoiceNumber).toBe("INV-7");
    expect(db.rpc).toHaveBeenCalledTimes(1);
  });
  it("saves nothing without an invoice number", async () => {
    db.rpc.mockResolvedValue({ data: null, error: null });
    const f = await single();
    await act(() => f().handleSave());
    expect(said()).toEqual(["Save failed"]);
    expect(saved()).toEqual([]);
  });
  it("only downloads what was saved, and says if that fails", async () => {
    const f = await single();
    await act(() => f().handleGeneratePdf());
    expect(h.download).not.toHaveBeenCalled();
    await act(() => f().handleSave());
    await act(() => f().handleGeneratePdf());
    expect(h.download).toHaveBeenCalledWith(expect.objectContaining({ invoiceNumber: "INV-7", jobRef: "AX-1", route: "Leeds to York" }));
    h.download.mockRejectedValue(new Error("no font"));
    await act(() => f().handleGeneratePdf());
    expect(said()).toEqual(["Invoice saved", "Invoice downloaded ✓", "Failed to generate PDF"]);
  });
  it("adds up hand-written lines, and drops one taken off", async () => {
    const { result } = renderHook(() => useSingleInvoice(undefined));
    await waitFor(() => expect(result.current.loading).toBe(false));
    const set = (i: number, d: string, n: number, p: number) => act(() => { const id = result.current.lineItems[i].id; result.current.handleLineItemChange(id, "description", d); result.current.handleLineItemChange(id, "quantity", n); result.current.handleLineItemChange(id, "unitPrice", p); });
    act(() => { result.current.setClientName("Pat"); result.current.addLineItem(); result.current.addLineItem(); });
    set(0, "Storage", 3, 12.5); set(1, "Cleaning", 1, 20); set(2, "Mistake", 1, 99);
    act(() => result.current.removeLineItem(result.current.lineItems[2].id));
    await act(() => result.current.handleSave());
    expect(saved()[0]).toMatchObject({ job_id: null, client_id: null, subtotal: 57.5, total: 57.5 });
  });
});

describe("recording a client's own invoice", () => {
  const theirs = { id: "c2", name: "Movers", company: "Movers Ltd" } as Client;
  const job = (id: string, over = {}) => ({ id, status: "completed", total_price: 100, abort_fee: null, ...over }) as unknown as EligibleJob;
  const pdf = new File(["x"], "theirs.pdf", { type: "application/pdf" });
  const done = vi.fn();
  function bill(first: EligibleJob[]) {
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    const hook = renderHook(({ jobs }) => useRecordSelfBill({ client: theirs, jobs, orgId: "o1", onRecorded: done }), { wrapper, initialProps: { jobs: first } });
    return { ...hook, now: () => hook.result.current };
  }
  it("expects our price, or the approved fee for an abort", () => {
    expect([job("a"), job("b", { total_price: null }), job("c", { status: "aborted", abort_fee: 40 }), job("d", { status: "aborted" })].map(expectedAmount)).toEqual([100, null, 40, null]);
  });
  it("starts at our prices, leaves an unknown one empty, and says how far off theirs is", () => {
    const f = bill([job("a"), job("b", { total_price: null })]);
    expect(f.now()).toMatchObject({ amounts: { a: "100.00", b: "" }, total: 100, expectedTotal: 100, unpricedCount: 1, difference: 0 });
    act(() => f.now().setAmounts({ a: "89.90", b: "" }));
    expect(f.now().difference).toBe(-10.1);
    expect(f.now().errors).toContain("Every job needs the amount they paid, above £0.");
  });
  it("keeps an amount already typed when another job is ticked, and forgets one unticked", () => {
    const f = bill([job("a")]);
    act(() => f.now().setAmounts({ a: "95.00" }));
    f.rerender({ jobs: [job("a"), job("b")] });
    expect(f.now().amounts).toEqual({ a: "95.00", b: "100.00" });
    f.rerender({ jobs: [job("b")] });
    expect(f.now().amounts).toEqual({ b: "100.00" });
  });
  it("records nothing until the form is complete, then records it once", async () => {
    const f = bill([job("a")]);
    await act(() => f.now().save());
    expect(f.now().showErrors).toBe(true);
    expect(f.now().errors).toEqual(["Enter their invoice number.", "Attach their invoice PDF."]);
    expect(h.record).not.toHaveBeenCalled();
    act(() => { f.now().setInvoiceNumber(" MV-1 "); f.now().setPdf(pdf); f.now().setAmounts({ a: "95.5" }); f.now().setReference("BACS 1"); });
    await act(() => f.now().save());
    expect(h.record).toHaveBeenCalledTimes(1);
    expect(h.record).toHaveBeenCalledWith({ orgId: "o1", clientId: "c2", invoiceNumber: " MV-1 ", issueDate: todayIso(), paidAt: todayIso(), lines: [{ jobId: "a", amount: 95.5 }], pdf, paymentReference: "BACS 1" });
    expect(done).toHaveBeenCalledWith("MV-1");
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ description: "MV-1 from Movers Ltd — 1 job, £95.50, paid." }));
  });
  it("keeps what was typed when it couldn't be recorded", async () => {
    h.record.mockRejectedValue(new Error("That invoice number is already recorded."));
    done.mockClear();
    const f = bill([job("a")]);
    act(() => { f.now().setInvoiceNumber("MV-1"); f.now().setPdf(pdf); });
    await act(() => f.now().save());
    expect(done).not.toHaveBeenCalled();
    expect(f.now()).toMatchObject({ invoiceNumber: "MV-1", saving: false });
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Could not record their invoice", description: "That invoice number is already recorded." }));
  });
});
