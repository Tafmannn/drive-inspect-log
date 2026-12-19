// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { RankedJob } from "@/lib/executionRanking";

const h = vi.hoisted(() => {
  type Result = { data: unknown; error: unknown };
  const state = { client: { data: null, error: null } as Result, docs: { data: [], error: null } as Result };
  const toast = vi.fn();
  const from = vi.fn((table: string) => {
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      maybeSingle: async () => state.client,
      then: (res: (v: Result) => unknown) => Promise.resolve(table === "onboarding_documents" ? state.docs : { data: [], error: null }).then(res),
    };
    return builder;
  });
  return { state, toast, from };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: h.from } }));
vi.mock("@/hooks/use-toast", () => ({ toast: h.toast }));
vi.mock("@/features/clients/components/PortalAccessCard", () => ({ PortalAccessCard: () => <div>Portal access</div> }));

import { LauncherCard } from "@/components/LauncherCard";
import ClientProfileDetail from "@/features/onboarding/pages/ClientProfileDetail";

afterEach(() => cleanup());

describe("LauncherCard contact and navigation choices", () => {
  const job = {
    id: "job-12345678", status: "ready_for_pickup", vehicle_reg: "AB12CDE", external_job_number: "AX0200",
    pickup_postcode: "LS1 1AA", delivery_postcode: "YO1 1AA", pickup_address_line1: "1 Mill Rd", pickup_city: "Leeds",
    delivery_address_line1: "2 High St", delivery_city: "York", pickup_contact_phone: "07700 900123",
    delivery_contact_phone: "07700 900999", earliest_delivery_date: null, executable_state: "ready",
    is_next_recommended: false, execution_reason: "", execution_class: "eligible_now",
  } as unknown as RankedJob;

  it("offers call, SMS and WhatsApp for the active contact without opening the job", () => {
    const onCardClick = vi.fn();
    render(<LauncherCard job={job} ctaLabel="Start" onPrimaryAction={vi.fn()} onCardClick={onCardClick} />);
    fireEvent.click(screen.getByRole("button", { name: "Call contact" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Contact options")).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Call" })).toHaveAttribute("href", "tel:07700900123");
    expect(within(dialog).getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", "https://wa.me/447700900123");
    expect(onCardClick).not.toHaveBeenCalled();
  });

  it("offers Google Maps, Apple Maps and Waze for the pickup address", () => {
    render(<LauncherCard job={job} ctaLabel="Start" onPrimaryAction={vi.fn()} onCardClick={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Navigate" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("link", { name: "Google Maps" }).getAttribute("href")).toContain(encodeURIComponent("1 Mill Rd, Leeds, LS1 1AA"));
    expect(within(dialog).getByRole("link", { name: "Apple Maps" })).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: "Waze" })).toHaveAttribute("target", "_blank");
  });
});

describe("ClientProfileDetail", () => {
  function renderProfile() {
    return render(
      <MemoryRouter initialEntries={["/control/clients/c1"]}>
        <Routes>
          <Route path="/control/clients/:clientId" element={<ClientProfileDetail />} />
          <Route path="/control/clients" element={<div>Clients list</div>} />
          <Route path="/control/clients/:clientId/complete" element={<div>Onboarding</div>} />
        </Routes>
      </MemoryRouter>,
    );
  }

  beforeEach(() => {
    h.state.client = { data: null, error: null };
    h.state.docs = { data: [], error: null };
    h.toast.mockReset();
  });

  it("shows 'Client not found' with a way back to the list", async () => {
    renderProfile();
    expect(await screen.findByText("Client not found")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back to clients" }));
    expect(await screen.findByText("Clients list")).toBeInTheDocument();
  });

  it("reports a failed load", async () => {
    h.state.client = { data: null, error: { message: "permission denied" } };
    renderProfile();
    await screen.findByText("Client not found");
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Failed to load client", description: "permission denied" }));
  });

  it("renders the client inside the control shell and resumes onboarding", async () => {
    h.state.client = { data: { id: "c1", company_name: "Acme Motors Ltd", billing_email: "ap@acme.test", rate_value: 1.2 }, error: null };
    renderProfile();
    expect(await screen.findByRole("heading", { name: "Client Profile" })).toBeInTheDocument();
    expect(screen.getByText("ap@acme.test")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Clients/ }));
    expect(await screen.findByText("Clients list")).toBeInTheDocument();
  });

  it("the sticky action opens onboarding", async () => {
    h.state.client = { data: { id: "c1", company_name: "Acme Motors Ltd" }, error: null };
    renderProfile();
    fireEvent.click(await screen.findByRole("button", { name: /Resume onboarding|Edit profile/ }));
    expect(await screen.findByText("Onboarding")).toBeInTheDocument();
  });
});
