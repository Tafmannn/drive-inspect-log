// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

const h = vi.hoisted(() => {
  type Result = { data: unknown; error: unknown };
  const state = {
    job: { data: null, error: null } as Result,
    expenses: { data: [], error: null } as Result,
    insert: { error: null } as { error: unknown },
    rpc: { data: "INV-0042", error: null } as Result,
  };
  const rpc = vi.fn(async () => state.rpc);
  const insert = vi.fn(async () => state.insert);
  const downloadInvoicePdf = vi.fn(async () => {});
  const findAlreadyInvoicedJobs = vi.fn(async () => new Set<string>());
  const toast = vi.fn();
  // Minimal chainable PostgREST stand-in: every filter returns the builder,
  // and awaiting it (or .single()) resolves to the table's canned result.
  const from = vi.fn((table: string) => {
    const result = () => (table === "jobs" ? state.job : state.expenses);
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: () => builder,
      single: async () => result(),
      insert,
      then: (res: (v: Result) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej),
    };
    return builder;
  });
  return { state, rpc, insert, from, downloadInvoicePdf, findAlreadyInvoicedJobs, toast };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: h.from, rpc: h.rpc } }));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ isAdmin: true, isSuperAdmin: false }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: h.toast }));
vi.mock("@/lib/orgHelper", () => ({ getOrgId: async () => "org-1" }));
vi.mock("@/lib/jobPricingApi", () => ({ withPricingOne: async (j: unknown) => j }));
vi.mock("@/lib/invoicePdf", () => ({ downloadInvoicePdf: h.downloadInvoicePdf }));
vi.mock("@/features/invoicing/api/createInvoice", () => ({
  findAlreadyInvoicedJobs: h.findAlreadyInvoicedJobs,
  isAlreadyInvoicedError: (e: { code?: string } | null) => e?.code === "ALREADY_INVOICED",
}));
vi.mock("@/features/abort/api/abortApi", () => ({ getCurrentAbortsForJobs: async () => new Map() }));
vi.mock("@/features/invoicing/hooks/useInvoiceSettings", () => ({ useOrgInvoiceSettings: () => ({ data: undefined }) }));
vi.mock("@/features/invoicing/api/invoiceDocument", () => ({ settingsToPdfFields: () => ({}) }));
vi.mock("@/components/AppHeader", () => ({
  AppHeader: ({ children }: { children?: React.ReactNode }) => <header>{children}</header>,
}));
vi.mock("@/components/BottomNav", () => ({ BottomNav: () => null }));

import { InvoiceGenerator } from "@/pages/InvoiceGenerator";

const JOB = {
  id: "job-1", status: "completed", vehicle_reg: "AB12 CDE", vehicle_make: "Ford", vehicle_model: "Focus",
  pickup_city: "Leeds", delivery_city: "York", delivery_address_line1: "1 High St", delivery_postcode: "YO1 1AA",
  client_name: "Acme Motors", admin_rate: 150, external_job_number: "AX-1",
};

function renderPage(path = "/invoices/new") {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/invoices/new" element={<InvoiceGenerator />} />
        <Route path="/jobs/:jobId/invoice" element={<InvoiceGenerator />} />
      </Routes>
    </MemoryRouter>,
  );
}

const saveButtons = () => screen.getAllByRole("button", { name: /save draft/i });
const pdfButtons = () => screen.getAllByRole("button", { name: /pdf/i });

beforeEach(() => {
  h.state.job = { data: JOB, error: null };
  h.state.expenses = { data: [], error: null };
  h.state.insert = { error: null };
  h.state.rpc = { data: "INV-0042", error: null };
  h.findAlreadyInvoicedJobs.mockResolvedValue(new Set());
  vi.clearAllMocks();
});
afterEach(() => cleanup());

describe("InvoiceGenerator reliability", () => {
  it("opening the generator never allocates an invoice number", async () => {
    renderPage("/jobs/job-1/invoice");
    await screen.findByText("AB12 CDE");
    expect(h.rpc).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText("Assigned on save")).toHaveValue("");
    pdfButtons().forEach((b) => expect(b).toBeDisabled());
  });

  it("a failed job load blocks saving instead of showing an empty invoice", async () => {
    h.state.job = { data: null, error: { message: "network down" } };
    renderPage("/jobs/job-1/invoice");
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    saveButtons().forEach((b) => expect(b).toBeDisabled());
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Failed to load" }));
  });

  it("a failed billable-expenses load is an error, not 'no expenses'", async () => {
    h.state.expenses = { data: null, error: { message: "RLS" } };
    renderPage("/jobs/job-1/invoice");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    saveButtons().forEach((b) => expect(b).toBeDisabled());
  });

  it("saves once, allocates the number at save time, then enables the PDF of the saved draft", async () => {
    renderPage("/jobs/job-1/invoice");
    await screen.findByText("AB12 CDE");
    const [save] = saveButtons();
    fireEvent.click(save);
    fireEvent.click(save); // double tap must not create a second invoice
    await screen.findByText(/Draft saved/);

    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.insert).toHaveBeenCalledTimes(1);
    expect(h.insert).toHaveBeenCalledWith(expect.objectContaining({
      invoice_number: "INV-0042", job_id: "job-1", client_name: "Acme Motors", status: "draft",
    }));
    expect(screen.getByPlaceholderText("Assigned on save")).toHaveValue("INV-0042");
    saveButtons().forEach((b) => expect(b).toBeDisabled());

    const [pdf] = pdfButtons();
    expect(pdf).toBeEnabled();
    fireEvent.click(pdf);
    await waitFor(() => expect(h.downloadInvoicePdf).toHaveBeenCalledTimes(1));
    expect(h.downloadInvoicePdf).toHaveBeenCalledWith(expect.objectContaining({ invoiceNumber: "INV-0042" }));
  });

  it("reuses the reserved number when a save is retried after a failure", async () => {
    h.state.insert = { error: { message: "timeout" } };
    renderPage("/jobs/job-1/invoice");
    await screen.findByText("AB12 CDE");
    fireEvent.click(saveButtons()[0]);
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Save failed" })));
    pdfButtons().forEach((b) => expect(b).toBeDisabled());

    h.state.insert = { error: null };
    await waitFor(() => expect(saveButtons()[0]).toBeEnabled());
    fireEvent.click(saveButtons()[0]);
    await screen.findByText(/Draft saved/);
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.insert).toHaveBeenCalledTimes(2);
  });

  it("refuses to save a job that is already invoiced, without allocating a number", async () => {
    h.findAlreadyInvoicedJobs.mockResolvedValue(new Set(["job-1"]));
    renderPage("/jobs/job-1/invoice");
    await screen.findByText("AB12 CDE");
    fireEvent.click(saveButtons()[0]);
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Already invoiced" })));
    expect(h.rpc).not.toHaveBeenCalled();
    expect(h.insert).not.toHaveBeenCalled();
  });

  it("requires a client name before saving a standalone invoice", async () => {
    renderPage();
    await waitFor(() => expect(saveButtons()[0]).toBeEnabled());
    fireEvent.click(saveButtons()[0]);
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Client name is required" }));
    expect(h.insert).not.toHaveBeenCalled();
  });
});
