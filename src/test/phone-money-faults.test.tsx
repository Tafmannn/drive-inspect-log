/** Faults on the phone pages that could lose a client's details, or give a wrong invoice or figure. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { db } from "./helpers/deskDb";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
const h = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => import("./helpers/deskDb"));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, isAdmin: true, isSuperAdmin: false }) }));
vi.mock("@/hooks/use-toast", () => ({ toast: h.toast, useToast: () => ({ toast: h.toast }) }));
vi.mock("@/components/AppHeader", () => ({ AppHeader: ({ children }: { children?: ReactNode }) => <header>{children}</header> }));
vi.mock("@/components/BottomNav", () => ({ BottomNav: () => null }));
vi.mock("@/features/onboarding/components/DocumentsUploader", () => ({ DocumentsUploader: () => null }));

import { ClientFormModal } from "@/features/clients/components/ClientFormModal";
import { ControlClients } from "@/features/control/pages/ControlClients";
import ClientOnboardingWizard from "@/features/onboarding/pages/ClientOnboardingWizard";
import { InvoiceGenerator } from "@/pages/InvoiceGenerator";
import { ControlProfitability } from "@/features/control/pages/ControlProfitability";
import { profitabilityKpis, type ProfitabilityRow } from "@/features/control/hooks/useControlProfitabilityData";
import type { Client } from "@/lib/clientApi";

const CLIENT = { id: "c1", org_id: "o1", name: "Pat", company: "Demo Motors", billing_email: "pay@example.com", email: "hi@example.com", billing_address: "1 Pay Road,\nLeeds", payment_terms: "Net 14", phone: null, address: null, notes: null, is_active: true, created_at: "", updated_at: "" } as unknown as Client;
const RATES = { client_id: "c1", org_id: "o1", rate_card_active: true, rate_per_mile: 1.4, minimum_charge: 75, agreed_price: null, waiting_rate_per_hour: null, rate_card_notes: "Keep" };
const show = (ui: ReactNode, path = "/", route = "/") => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[path]}><Routes><Route path={route} element={ui} /><Route path="*" element={null} /></Routes></MemoryRouter>
  </QueryClientProvider>,
);
const writes = (table: string) => db.writes.filter((w) => w.table === table);

beforeEach(() => {
  db.reset(); h.toast.mockReset();
  db.tables = { user_profiles: [{ auth_user_id: "me", org_id: "o1" }], clients: [CLIENT as never], client_rate_cards: [RATES] };
});

describe("editing a client", () => {
  const open = (client: Client) => show(<ClientFormModal open onOpenChange={() => {}} client={client} />);
  const save = () => fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

  it("leaves an archived client archived, and rates nobody changed alone", async () => {
    open({ ...CLIENT, is_active: false });
    await waitFor(() => expect(screen.getByLabelText("Rate £/mile")).toHaveValue(1.4));
    save();
    await waitFor(() => expect(writes("clients")).toHaveLength(1));
    expect(writes("clients")[0].row).not.toHaveProperty("is_active");
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Client updated" })));
    expect(writes("client_rate_cards")).toEqual([]);
  });

  it("opens from the menu on the clients list, rather than the client's page", async () => {
    show(<Routes><Route path="/" element={<ControlClients />} /><Route path="*" element={<p>Client page</p>} /></Routes>, "/", "/*");
    fireEvent.keyDown(await screen.findByRole("button", { name: "Client actions" }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
    expect(await screen.findByRole("button", { name: "Save Changes" })).toBeInTheDocument();
    expect(screen.queryByText("Client page")).toBeNull();
  });

  it("saves changed rates with the rest of the card", async () => {
    open(CLIENT);
    await waitFor(() => expect(screen.getByLabelText("Rate £/mile")).toHaveValue(1.4));
    fireEvent.change(screen.getByLabelText("Rate £/mile"), { target: { value: "1.6" } });
    save();
    await waitFor(() => expect(writes("client_rate_cards")).toHaveLength(1));
    expect(writes("client_rate_cards")[0].row).toMatchObject({ rate_per_mile: 1.6, minimum_charge: 75, rate_card_active: true, rate_card_notes: "Keep" });
  });

  it("never saves over rates that didn't load, and can load them again", async () => {
    db.fail.add("client_rate_cards");
    open(CLIENT);
    expect(await screen.findByText("The rate card didn't load")).toBeInTheDocument();
    expect(screen.queryByLabelText("Rate £/mile")).toBeNull();
    db.fail.clear();
    save();
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Client updated" })));
    expect(writes("client_rate_cards")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByLabelText("Rate £/mile")).toHaveValue(1.4));
  });
});

describe("setting up a client", () => {
  const open = () => show(<ClientOnboardingWizard />, "/control/clients/c1/complete", "/control/clients/:clientId/complete");

  it("shows no form to save when the details didn't load", async () => {
    db.fail.add("clients");
    open();
    expect(await screen.findByText("Unable to load this client's details")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /next/i })).toBeNull();
    db.fail.clear();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByDisplayValue("Demo Motors")).toBeInTheDocument();
    expect(db.writes).toEqual([]);
  });

  it("doesn't make up payment terms nobody set", async () => {
    db.tables.clients = [{ ...CLIENT, payment_terms: null }];
    open();
    await screen.findByDisplayValue("Demo Motors");
    fireEvent.click(screen.getByRole("button", { name: /next/i }));
    expect(await screen.findByLabelText("Payment terms")).toHaveValue("");
    expect(writes("clients")[0].row).toMatchObject({ payment_terms: null, rate_type: null });
    fireEvent.click(screen.getByRole("button", { name: /next/i }));
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ description: "Payment terms are required." }));
  });
});

describe("the single-job invoice", () => {
  const JOB = { id: "j1", org_id: "o1", status: "completed", vehicle_reg: "AB12 CDE", vehicle_make: "Ford", vehicle_model: "Focus", client_id: "c1", client_name: "Pat", client_company: "Demo Motors", client_email: "old@example.com", delivery_contact_name: "Whoever Signed", delivery_company: "The Buyer", delivery_address_line1: "9 Drop Street", delivery_city: "York", delivery_postcode: "YO1 1AA" };
  const open = (job = {}, price: number | null = 150) => {
    Object.assign(db.tables, { jobs: [{ ...JOB, ...job }], job_pricing: [{ job_id: "j1", total_price: price, admin_rate: null, rate_per_mile: null }], expenses: [], invoices: [], invoice_items: [], organisations: [{ id: "o1", vat_registered: false }] });
    db.rpc.mockImplementation(async (name: string) => ({ data: name === "allocate_invoice_number" ? "INV-1" : null, error: null }));
    show(<InvoiceGenerator />, "/invoice/new/j1", "/invoice/new/:jobId");
  };
  const save = () => fireEvent.click(screen.getAllByRole("button", { name: "Save Draft" })[0]);

  it("bills the client, on their terms, and keeps it on their account", async () => {
    open();
    expect(await screen.findByDisplayValue("Demo Motors")).toBeInTheDocument();
    expect(screen.getByDisplayValue("1 Pay Road, Leeds")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Whoever Signed")).toBeNull();
    save();
    await waitFor(() => expect(writes("invoices")).toHaveLength(1));
    expect(writes("invoices")[0].row).toMatchObject({ client_id: "c1", job_id: "j1", client_name: "Pat", client_email: "pay@example.com", client_address: "1 Pay Road, Leeds", payment_terms: "Net 14", total: 150 });
  });

  it("won't save a job with no price as free", async () => {
    open({}, null);
    expect(await screen.findByText(/1 line has no price/)).toBeInTheDocument();
    save();
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Not ready to save yet" }));
    expect(writes("invoices")).toEqual([]);
    expect(db.rpc).not.toHaveBeenCalledWith("allocate_invoice_number", expect.anything());
  });

  it("points to recording their invoice for a client who sends their own", async () => {
    db.tables.clients = [{ ...CLIENT, billing_method: "self_billed" }];
    open();
    expect(await screen.findByRole("link", { name: "Record their invoice" })).toHaveAttribute("href", "/control/invoice-prep?clientId=c1");
    save();
    expect(writes("invoices")).toEqual([]);
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ description: "This client sends you their own invoice, so record theirs instead." }));
  });

  it("asks for the PO a client needs, and leaves off fuel already in their price", async () => {
    db.tables.clients = [{ ...CLIENT, po_required: true, fuel_policy: "included" }];
    open();
    db.tables.expenses = [{ id: "f", job_id: "j1", is_hidden: false, billable_on_pod: true, category: "Fuel", amount: 30 }];
    expect(await screen.findByText(/Fuel is left off/)).toBeInTheDocument();
    save();
    expect(writes("invoices")).toEqual([]);
    fireEvent.change(screen.getByLabelText("Client PO / reference *"), { target: { value: "PO-7" } });
    save();
    await waitFor(() => expect(writes("invoices")).toHaveLength(1));
    expect(writes("invoices")[0].row).toMatchObject({ client_ref: "PO-7", total: 150 });
  });

  it("says so when the job has no client, and doesn't fill in the delivery address", async () => {
    open({ client_id: null });
    expect(await screen.findByText(/isn't linked to a client/)).toBeInTheDocument();
    expect(screen.queryByDisplayValue(/Drop Street/)).toBeNull();
    save();
    await waitFor(() => expect(writes("invoices")).toHaveLength(1));
    expect(writes("invoices")[0].row).toMatchObject({ client_id: null, client_name: "Pat", client_address: null });
  });
});

describe("profitability", () => {
  const row = (o: Partial<ProfitabilityRow>) => ({ revenue: 100, cost: 40, margin: 60, priceMissing: false, costIncomplete: false, ...o }) as ProfitabilityRow;
  it("leaves a job with no price out of every sum", () => {
    expect(profitabilityKpis([row({}), row({ revenue: 0, cost: 30, margin: -30, priceMissing: true })])).toMatchObject({ jobCount: 2, jobsWithoutPrice: 1, totalRevenue: 100, totalCost: 40, netMargin: 60, marginPct: 60 });
  });
  it("shows it as not known on the page", async () => {
    Object.assign(db.tables, { jobs: [{ id: "j1", status: "completed", is_hidden: false, is_test: false, vehicle_reg: "AB12 CDE", completed_at: new Date().toISOString(), driver_id: null }], job_pricing: [], expenses: [], invoice_expenses: [] });
    show(<ControlProfitability />);
    expect(await screen.findByText(/1 job has no price, so it isn't/)).toBeInTheDocument();
    expect(screen.getAllByText("No price").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Not known").length).toBeGreaterThan(0);
  });
});
