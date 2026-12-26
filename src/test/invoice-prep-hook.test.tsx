/** Preparing an invoice: what can be ticked, what stops it being created, invoicing cancelled work again, and the preview. */
import type { ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EligibleJob } from "@/features/invoicing/hooks/useInvoicePrepData";
import type { InvoiceRecord } from "@/features/invoicing/hooks/useInvoices";

const h = vi.hoisted(() => ({
  jobs: {} as Record<string, unknown[]>, clients: [] as Record<string, unknown>[], expenses: [] as { job_id: string }[], settings: undefined as unknown,
  load: vi.fn(), create: vi.fn(), email: vi.fn(), pack: vi.fn(), toast: vi.fn(), jobIds: vi.fn(), pdf: vi.fn(), save: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("@/hooks/use-toast", () => ({ toast: h.toast }));
vi.mock("@/hooks/useClients", () => ({ useClients: () => ({ data: h.clients }) }));
// The same cache key and freshness as the real read, so what is remembered between visits behaves the same.
vi.mock("@/features/invoicing/hooks/useInvoicePrepData", () => ({
  useEligibleJobs: (client: { id: string } | null) => useQuery({ queryKey: ["invoice-prep-eligible", client?.id ?? null], enabled: !!client, staleTime: 15_000, queryFn: () => h.load(client!.id) }),
}));
vi.mock("@/features/invoicing/hooks/useInvoiceSettings", () => ({
  useOrgInvoiceSettings: () => ({ data: h.settings, isLoading: false }),
  useBillableExpenses: (ids: string[]) => ({ data: h.expenses.filter((e) => ids.includes(e.job_id)), isLoading: false, isError: false }),
}));
vi.mock("@/features/invoicing/hooks/useInvoices", () => ({ useInvoices: () => ({ data: [], isLoading: false }) }));
vi.mock("@/features/invoicing/hooks/useInvoiceActions", () => ({ useInvoiceActions: () => ({ actions: { email: h.email }, isBusy: () => false, dialogs: null }) }));
vi.mock("@/features/invoicing/hooks/useCreateInvoice", () => ({ useCreateInvoice: () => ({ mutateAsync: h.create, isPending: false }) }));
vi.mock("@/features/invoicing/api/packPreparation", () => ({ startPackInBackground: h.pack, usePackState: () => undefined }));
vi.mock("@/features/invoicing/api/createInvoice", () => ({ getInvoiceJobIds: h.jobIds }));
vi.mock("@/features/invoicing/api/receiptExport", () => ({ downloadBlob: h.save }));
vi.mock("@/lib/invoicePdf", () => ({ generateInvoicePdf: h.pdf }));

import { useInvoicePrep } from "@/features/invoicing/hooks/useInvoicePrep";
import { buildInvoiceDraft } from "@/features/invoicing/lib/invoiceMath";

const readiness = (over = {}) => ({ ready: true, blockers: [], warnings: [], alreadyInvoiced: false, ...over });
const job = (id: string, over = {}) => ({ id, external_job_number: id.toUpperCase(), vehicle_reg: `${id} REG`, vehicle_make: "", vehicle_model: "", job_date: "2026-11-02", completed_at: "2026-11-02T10:00:00Z", total_price: 100, status: "completed", client_id: "c1", pickup_city: "Leeds", delivery_city: "Hull", readiness: readiness(), ...over }) as unknown as EligibleJob;
const notReady = (id: string, over = {}) => job(id, { readiness: readiness({ ready: false }), ...over });
const invoiced = (id: string) => job(id, { readiness: readiness({ ready: false, alreadyInvoiced: true }) });
const cost = (id: string, job_id: string, category: string, amount: number) => ({ id, job_id, category, amount, vat_amount: null, date: "2026-11-02", supplier: null, label: null, receipts: [] });
const old = (over = {}) => ({ id: "i1", invoice_number: "INV-1", client_id: "c1", status: "cancelled", ...over }) as InvoiceRecord;
const said = () => h.toast.mock.calls.map(([t]) => t as { title: string; description?: string });

let client: QueryClient;
function open(path = "/", opts?: Parameters<typeof useInvoicePrep>[0]) {
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}>{children}</MemoryRouter></QueryClientProvider>;
  const hook = renderHook(() => useInvoicePrep(opts), { wrapper });
  return { ...hook, now: () => hook.result.current };
}
async function onClient(id = "c1") {
  const page = open();
  act(() => page.now().handleClientChange(id));
  await waitFor(() => expect(page.now().billableJobs.length + page.now().invoicedCount).toBeGreaterThan(0));
  return page;
}
const ticked = (p: { now: () => ReturnType<typeof useInvoicePrep> }) => [...p.now().selectedJobIds].sort((a, b) => a.localeCompare(b));

beforeEach(() => {
  vi.clearAllMocks(); sessionStorage.clear();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  window.scrollTo = vi.fn();
  h.clients = [{ id: "c1", name: "Pat", company: "Demo Motors", email: "pat@example.com", billing_email: "bills@example.com", address: "1 Road", payment_terms: "Net 30" }, { id: "c2", name: "Movers", billing_method: "self_billed" }];
  h.jobs = { c1: [job("a"), job("b")] };
  h.expenses = []; h.settings = { orgId: "o1", vatRegistered: false, business: {} };
  h.load.mockImplementation(async (id: string) => h.jobs[id] ?? []);
  h.create.mockImplementation(async (input: Parameters<typeof buildInvoiceDraft>[0]) => ({ invoiceId: "n1", invoiceNumber: "INV-9", jobCount: input.jobs.length, issueDate: "2026-11-20", dueDate: "2026-12-20", paymentTerms: "Payable within 30 days", draft: buildInvoiceDraft(input) }));
  h.pdf.mockResolvedValue(new Blob(["pdf"]));
});

describe("ticking jobs", () => {
  it("takes only ready jobs with Select all, and never one already invoiced", async () => {
    h.jobs.c1 = [job("a"), notReady("b"), invoiced("c")];
    const p = await onClient();
    act(() => p.now().setShowInvoiced(true));
    act(() => p.now().toggleAll());
    expect(ticked(p)).toEqual(["a"]);
    act(() => { p.now().toggleJob("b"); p.now().toggleJob("c"); });
    expect(ticked(p)).toEqual(["a"]);
    act(() => p.now().toggleAll());
    expect(ticked(p)).toEqual([]);
  });
  it("lets an admin allow a held-up job, but never an unapproved abort or one already invoiced", async () => {
    h.jobs.c1 = [notReady("late"), notReady("abort", { status: "aborted" }), invoiced("done")];
    const p = await onClient();
    act(() => ["late", "abort", "done"].forEach((id) => p.now().invoiceOverrides.acknowledge(id)));
    act(() => ["late", "abort", "done"].forEach((id) => p.now().toggleJob(id)));
    expect(ticked(p)).toEqual(["late"]);
    act(() => p.now().toggleJob("late"));
    expect(ticked(p)).toEqual([]);
  });
  it("starts clean for each client", async () => {
    const heard = vi.fn();
    const p = open("/", { onClientChange: heard });
    act(() => p.now().handleClientChange("c1"));
    await waitFor(() => expect(p.now().billableJobs).toHaveLength(2));
    act(() => { p.now().toggleAll(); p.now().setClientRef("PO-1"); });
    act(() => p.now().handleClientChange("c2"));
    expect(ticked(p)).toEqual([]);
    expect(p.now().clientRef).toBe("");
    expect(p.now().selfBilled).toBe(true);
    expect(heard.mock.calls).toEqual([["c1"], ["c2"]]);
  });
  it("opens a corrected abort from a link only when its fee is ready to bill", async () => {
    h.jobs.c1 = [job("a", { status: "aborted", abort_fee: 40 }), notReady("b", { status: "aborted" })];
    const ready = open("/?clientId=c1&abortCorrectionJob=a");
    await waitFor(() => expect(ticked(ready)).toEqual(["a"]));
    expect(ready.now().draft.total).toBe(40);
    const held = open("/?clientId=c1&abortCorrectionJob=b");
    await waitFor(() => expect(held.now().billableJobs).toHaveLength(2));
    expect(ticked(held)).toEqual([]);
  });
});

describe("what goes on the invoice", () => {
  it("bills an abort at its fee, adds ticked expenses only, and an untick is kept", async () => {
    h.jobs.c1 = [job("a", { total_price: 150.1 }), job("b", { status: "aborted", total_price: 500, abort_fee: 40 })];
    h.expenses = [cost("fuel", "a", "Fuel", 20.2), cost("toll", "a", "Tolls", 5)];
    const p = await onClient();
    act(() => p.now().toggleAll());
    expect(p.now().draft).toMatchObject({ transportTotal: 190.1, expensesTotal: 20.2, vatAmount: 0, total: 210.3 });
    act(() => p.now().setExpensesSelected(["fuel"], false));
    act(() => p.now().setExpensesSelected(["toll"], true));
    expect(p.now().draft.expenseLines.map((l) => l.expense_id)).toEqual(["toll"]);
  });
  it("adds 20% VAT on jobs and expenses only while the business is registered", async () => {
    h.settings = { orgId: "o1", vatRegistered: true };
    h.expenses = [cost("fuel", "a", "Fuel", 20)];
    const p = await onClient();
    act(() => p.now().toggleJob("a"));
    expect(p.now().draft).toMatchObject({ subtotal: 120, vatRate: 20, vatAmount: 24, total: 144 });
  });
});

describe("creating it", () => {
  const nothingCreated = () => expect(h.create).not.toHaveBeenCalled();
  it("creates nothing without jobs, a price, settings, or for a client who invoices themselves", async () => {
    h.jobs = { c1: [job("free", { total_price: null })], c2: [job("theirs", { client_id: "c2" })] };
    const p = await onClient();
    await act(() => p.now().handleCreateInvoice());
    act(() => p.now().toggleAll());
    expect(p.now().unpricedSelected).toHaveLength(1);
    expect(p.now().createDisabled).toBe(true);
    await act(() => p.now().handleCreateInvoice());
    const theirs = await onClient("c2");
    act(() => theirs.now().toggleAll());
    expect(ticked(theirs)).toEqual(["theirs"]);
    await act(() => theirs.now().handleCreateInvoice());
    h.settings = undefined; h.jobs.c1 = [job("a")]; client.clear();
    const unset = await onClient();
    act(() => unset.now().toggleAll());
    expect(unset.now().createDisabled).toBe(true);
    await act(() => unset.now().handleCreateInvoice());
    nothingCreated();
  });
  it("won't create one without the PO the client insists on", async () => {
    h.clients[0].po_required = true;
    const p = await onClient();
    act(() => { p.now().toggleJob("a"); p.now().setClientRef("  "); });
    await act(() => p.now().handleCreateInvoice());
    nothingCreated();
    expect(said()).toEqual([expect.objectContaining({ title: "PO / reference required" })]);
    act(() => p.now().setClientRef("PO-7"));
    await act(() => p.now().handleCreateInvoice());
    expect(h.create).toHaveBeenCalledWith(expect.objectContaining({ clientRef: "PO-7", orgId: "o1", vatRegistered: false }));
  });
  it("shows the draft it made, clears the ticks and sends nothing", async () => {
    const p = await onClient();
    act(() => p.now().toggleAll());
    await act(() => p.now().handleCreateInvoice());
    expect(p.now().createdRecord).toMatchObject({ id: "n1", org_id: "o1", invoice_number: "INV-9", client_email: "bills@example.com", client_address: "1 Road", client_ref: null, total: 200, status: "draft", due_date: "2026-12-20" });
    expect(ticked(p)).toEqual([]);
    expect(h.pack).toHaveBeenCalledTimes(1);
    expect(h.email).not.toHaveBeenCalled();
  });
  it("Create and email only opens the step that confirms who it goes to", async () => {
    h.expenses = [cost("fuel", "a", "Fuel", 20)];
    const p = await onClient();
    act(() => p.now().toggleJob("a"));
    await act(() => p.now().handleCreateInvoice({ thenEmail: true }));
    expect(h.email).toHaveBeenCalledWith(expect.objectContaining({ id: "n1", total: 120 }));
    expect(said()[0].description).toBe("INV-9 — 1 job + 1 expense invoiced. Confirm the recipient to send it.");
  });
  it.each([[new Error("JOB_ALREADY_INVOICED"), "JOB_ALREADY_INVOICED"], ["odd", "Something went wrong."]])("keeps everything ticked when it fails (%#)", async (failure, text) => {
    h.create.mockRejectedValue(failure);
    const p = await onClient();
    act(() => { p.now().toggleAll(); p.now().setClientRef("PO-1"); });
    await act(() => p.now().handleCreateInvoice({ thenEmail: true }));
    expect(ticked(p)).toEqual(["a", "b"]);
    expect(p.now().clientRef).toBe("PO-1");
    expect(p.now().createdRecord).toBeNull();
    expect(h.email).not.toHaveBeenCalled();
    expect(said()).toEqual([expect.objectContaining({ title: "Invoice Creation Failed", description: text })]);
  });
});

describe("invoicing cancelled work again", () => {
  it("ticks its jobs that can be billed and says how many were left off", async () => {
    h.jobs.c1 = [job("a"), invoiced("b"), notReady("c"), job("other")];
    h.jobIds.mockResolvedValue(["a", "b", "c", "moved"]);
    const p = open();
    await act(() => p.now().handleReinvoice(old()));
    await waitFor(() => expect(ticked(p)).toEqual(["a"]));
    expect(said()).toHaveLength(1);
    expect(said()[0]).toMatchObject({ title: "Re-invoicing INV-1", description: expect.stringMatching(/^1 job ticked\. 3 could not be/) });
    expect(h.create).not.toHaveBeenCalled();
  });
  it("waits for a fresh list, so a job freed by the cancellation is ticked", async () => {
    h.jobs.c1 = [invoiced("a")];
    (await onClient()).unmount();
    h.jobs.c1 = [job("a")]; h.jobIds.mockResolvedValue(["a"]);
    await client.invalidateQueries({ queryKey: ["invoice-prep-eligible"] });
    const p = open();
    await act(() => p.now().handleReinvoice(old()));
    await waitFor(() => expect(ticked(p)).toEqual(["a"]));
    expect(said().map((t) => t.title)).toEqual(["Re-invoicing INV-1"]);
  });
  it("says nothing about the jobs while the list can't be refreshed, then carries on once it can", async () => {
    h.jobs.c1 = [invoiced("a")];
    (await onClient()).unmount();
    h.jobs.c1 = [job("a")]; h.jobIds.mockResolvedValue(["a"]);
    await client.invalidateQueries({ queryKey: ["invoice-prep-eligible"] });
    h.load.mockRejectedValueOnce(new Error("offline"));
    const p = open();
    await act(() => p.now().handleReinvoice(old()));
    await waitFor(() => expect(p.now().eligibleError).toBeTruthy());
    expect(said()).toEqual([]);
    await act(async () => { await p.now().jobsQuery.refetch(); });
    await waitFor(() => expect(ticked(p)).toEqual(["a"]));
  });
  it("forgets it when someone else is picked instead", async () => {
    h.jobIds.mockResolvedValue(["a"]);
    let answer: (v: unknown[]) => void = () => undefined;
    h.load.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    const p = open();
    await act(() => p.now().handleReinvoice(old()));
    act(() => p.now().handleClientChange("c2"));
    await act(async () => answer([job("a")]));
    act(() => p.now().handleClientChange("c1"));
    await waitFor(() => expect(p.now().billableJobs).toHaveLength(1));
    expect(ticked(p)).toEqual([]);
    expect(said()).toEqual([]);
  });
  it("says so when every job is ready, and when none is", async () => {
    h.jobIds.mockResolvedValue(["a", "b"]);
    const all = open();
    await act(() => all.now().handleReinvoice(old()));
    await waitFor(() => expect(said()[0]?.description).toBe("2 jobs ticked. Review the lines and expenses, then create the invoice."));
    h.toast.mockClear(); client.clear(); h.jobs.c1 = [invoiced("a"), invoiced("b")];
    const none = open();
    await act(() => none.now().handleReinvoice(old()));
    await waitFor(() => expect(said()[0]).toMatchObject({ title: "Nothing to re-invoice from INV-1", variant: "destructive" }));
  });
  it.each([
    [old({ client_id: null }), async () => ["a"], "Pick the client first"], [old({ client_id: "archived" }), async () => ["a"], "Pick the client first"],
    [old(), async () => [], "No jobs on this invoice"], [old(), async () => { throw new Error("offline"); }, "Could not start re-invoice"],
  ])("changes nothing when it can't start (%#)", async (invoice, ids, title) => {
    h.jobIds.mockImplementation(ids);
    const p = open();
    await act(() => p.now().handleReinvoice(invoice));
    expect(said()).toEqual([expect.objectContaining({ title })]);
    expect(p.now().selectedClientId).toBeNull();
  });
});

describe("the preview", () => {
  it("shows what will be billed under the word PREVIEW, and saves nothing", async () => {
    h.expenses = [cost("fuel", "a", "Fuel", 20)];
    const p = await onClient();
    await act(() => p.now().handlePreviewPdf());
    expect(h.pdf).not.toHaveBeenCalled();
    act(() => { p.now().toggleJob("a"); p.now().setClientRef(" PO-7 "); });
    await act(() => p.now().handlePreviewPdf());
    expect(h.pdf.mock.calls[0][0]).toMatchObject({
      invoiceNumber: "PREVIEW", clientEmail: "bills@example.com", clientRef: "PO-7", paymentTerms: "Payable within 30 days", vatRate: 0,
      lineItems: [{ unitPrice: 100, expenseAmount: 20 }], expenseSchedule: [{ ref: "R01", jobRef: "A", vehicleReg: "a REG", gross: 20 }],
    });
    expect(h.save).toHaveBeenCalledWith(expect.any(Blob), "invoice_PREVIEW.pdf");
    expect(h.create).not.toHaveBeenCalled();
    expect(p.now().isPreviewing).toBe(false);
  });
  it.each([[new Error("no font"), "no font"], ["odd", "Unknown error"]])("says when it couldn't be made (%#)", async (failure, text) => {
    h.pdf.mockRejectedValue(failure);
    const p = await onClient();
    act(() => p.now().toggleJob("a"));
    await act(() => p.now().handlePreviewPdf());
    expect(said()).toEqual([expect.objectContaining({ title: "Preview Failed", description: text })]);
    expect(p.now().isPreviewing).toBe(false);
  });
});
