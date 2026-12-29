/** The last desktop office pages: proof of delivery, organisation set-up, every job on record, and timesheets. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { openDesk } from "./helpers/openDesk";
import { db } from "./helpers/deskDb";

const h = vi.hoisted(() => ({ job: { data: undefined as unknown, isLoading: false, error: null as unknown, refetch: vi.fn() }, close: vi.fn(), override: vi.fn(), who: { isAdmin: true, isSuperAdmin: true } }));
vi.mock("@/integrations/supabase/client", () => import("./helpers/deskDb"));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, ...h.who }) }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => true }));
vi.mock("@/hooks/useCanViewPod", () => ({ useCanViewPod: () => true }));
vi.mock("@/hooks/useJobs", async (real) => ({ ...(await real<object>()), useJob: () => h.job }));
vi.mock("@/lib/api", async (real) => ({ ...(await real<object>()), completeJobRpc: h.close, completeJobWithOverride: h.override }));

import { PodReport } from "@/pages/PodReport";

type Pages = typeof import("@/features/control/desktop/pod") & typeof import("@/features/control/desktop/jobs/JobRecords") & typeof import("@/features/control/desktop/admin") & typeof import("@/features/control/desktop/platform");
let P: Pages;
beforeAll(async () => {
  const [a, b, c, d] = await Promise.all([import("@/features/control/desktop/pod"), import("@/features/control/desktop/jobs/JobRecords"), import("@/features/control/desktop/admin"), import("@/features/control/desktop/platform")]);
  P = { ...a, ...b, ...c, ...d } as Pages;
}, 60_000);

const inspection = (type: string) => ({ id: type, job_id: "j1", type, inspected_at: "2026-12-03T10:00:00Z", created_at: "2026-12-03T10:00:00Z", odometer: 100, fuel_level_percent: 50, driver_signature_url: "x", customer_signature_url: "x", customer_name: "Sam", archived_at: null, run_id: null });
const job = (o = {}) => ({ id: "j1", org_id: "o1", status: "pod_ready", vehicle_reg: "AB12 CDE", vehicle_make: "BMW", vehicle_model: "320d", vehicle_colour: "Blue", external_job_number: "AX-1", client_name: "Demo", pickup_city: "Leeds", delivery_city: "York", inspections: [inspection("pickup")], damage_items: [], photos: [], has_pickup_inspection: true, has_delivery_inspection: false, current_run_id: null, created_at: "2026-12-01T10:00:00Z", ...o });

beforeEach(() => {
  db.reset(); sessionStorage.clear(); h.close.mockReset().mockResolvedValue(undefined); h.override.mockReset().mockResolvedValue({ deliveryConfirmed: true });
  h.who = { isAdmin: true, isSuperAdmin: true };
  h.job = { data: job(), isLoading: false, error: null, refetch: vi.fn() };
});

describe("proof of delivery", () => {
  const open = () => openDesk("/jobs/j1/pod", { "/jobs/:jobId/pod": <P.PodDesk /> });
  const panel = () => screen.getByRole("complementary", { name: "Checks and sending" });
  it("keeps Close off until every gap is dealt with, then asks first", async () => {
    open();
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(/AB12 CDE has \d+ gaps? to deal with before closing/);
    expect(within(panel()).getByRole("button", { name: "Close job" })).toBeDisabled();
    expect(screen.getByText("Proof of Delivery")).toBeInTheDocument();
    for (let b = within(panel()).queryAllByRole("button", { name: /^Acknowledge:/ })[0]; b; b = within(panel()).queryAllByRole("button", { name: /^Acknowledge:/ })[0]) fireEvent.click(b);
    fireEvent.click(within(panel()).getByRole("button", { name: "Close job" }));
    const ask = await screen.findByRole("alertdialog");
    expect(within(ask).getByRole("button", { name: "Close job" })).toBeDisabled();
    fireEvent.change(within(ask).getByLabelText("Why is it being closed with gaps?"), { target: { value: "Customer confirmed by phone" } });
    fireEvent.click(within(ask).getByRole("button", { name: "Close job" }));
    await waitFor(() => expect(h.override).toHaveBeenCalledWith("j1", "Customer confirmed by phone"));
    expect(h.close).not.toHaveBeenCalled();
  });
  it("asks for a reason on a phone too, before closing with gaps", async () => {
    openDesk("/jobs/j1/pod", { "/jobs/:jobId/pod": <PodReport /> });
    const close = await screen.findByRole("button", { name: /Confirm Review/ });
    expect(close).toBeDisabled();
    const next = () => screen.queryAllByRole("button", { name: /^Acknowledge/ })[0];
    for (let b = next(); b; b = next()) fireEvent.click(b);
    expect(close).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Why is this being closed with evidence missing?"), { target: { value: "Confirmed by phone" } });
    fireEvent.click(close);
    await waitFor(() => expect(h.override).toHaveBeenCalledWith("j1", "Confirmed by phone"));
    expect(h.close).not.toHaveBeenCalled();
  });
  it("has nothing to close on a finished job", async () => {
    h.job.data = job({ status: "completed" });
    open();
    expect(await screen.findByRole("heading", { level: 1, name: "AB12 CDE is delivered and closed" })).toBeInTheDocument();
    expect(within(panel()).queryByRole("button", { name: "Close job" })).toBeNull();
  });
  it("tells a failed read from a missing job, and an aborted one", async () => {
    h.job = { data: undefined, isLoading: false, error: { code: "500" }, refetch: vi.fn() };
    const { unmount } = open();
    expect(await screen.findByText(/Unable to load this proof of delivery/i)).toBeInTheDocument();
    unmount();
    h.job = { data: job({ status: "aborted" }), isLoading: false, error: null, refetch: vi.fn() };
    open();
    expect(await screen.findByRole("heading", { level: 1, name: "There is no proof of delivery" })).toBeInTheDocument();
  });
  it("leaves a driver's page as it was", async () => {
    h.who = { isAdmin: false, isSuperAdmin: false };
    open();
    expect((await screen.findAllByText("POD Report")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("complementary", { name: "Checks and sending" })).toBeNull();
  });
});

describe("organisation set-up", () => {
  const open = () => openDesk("/super-admin/orgs/o1/complete", { "/super-admin/orgs/:orgId/complete": <P.PlatformOrgSetUp />, "/super-admin/orgs/:orgId": <p>Profile</p> });
  it("won't save without a name and contact email, then saves once", async () => {
    db.tables = { organisations: [{ id: "o1", name: "Sample Org", main_contact_email: "a@example.com", status: "active", company_number: "123" }] };
    open();
    const name = await screen.findByLabelText("Organisation name *");
    fireEvent.change(name, { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(screen.getByText("Add the organisation's name.")).toBeInTheDocument();
    expect(db.writes).toEqual([]);
    fireEvent.change(name, { target: { value: "New Org" } });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));
    expect(await screen.findByText("Profile")).toBeInTheDocument();
    expect(JSON.stringify(db.writes)).toContain("New Org");
    expect(JSON.stringify(db.writes)).toContain("123");
  });
  it("shows no form to save over details that didn't load", async () => {
    db.fail.add("organisations");
    open();
    expect(await screen.findByText(/Unable to load this organisation's details/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save details" })).toBeNull();
  });
});

describe("every job on record", () => {
  it("finds an archived job and puts it back only once agreed", async () => {
    db.tables = { jobs: [{ ...job(), is_hidden: true }, { ...job({ id: "j2", vehicle_reg: "ZZ99 ZZZ", client_name: "Other" }), is_hidden: true }], job_pricing: [] };
    openDesk("/jobs/master?show=archived&search=ab12cde", { "/jobs/master": <P.JobRecords /> });
    expect(await screen.findByRole("heading", { level: 1, name: "2 archived jobs" })).toBeInTheDocument();
    expect(screen.getByText("1 of 2")).toBeInTheDocument();
    expect(screen.getByText("No price recorded")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Put back" }));
    expect(db.writes).toEqual([]);
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Put back" }));
    await waitFor(() => expect(JSON.stringify(db.writes)).toContain('"is_hidden":false'));
  });
});

describe("timesheets", () => {
  it("never shows no work when the days didn't load", async () => {
    db.fail.add("expenses");
    openDesk("/admin/timesheets", { "/admin/timesheets": <P.WorkDays /> });
    expect(await screen.findByText(/Unable to load timesheets/i)).toBeInTheDocument();
    expect(screen.queryByText(/Nothing recorded/)).toBeNull();
  });
});
