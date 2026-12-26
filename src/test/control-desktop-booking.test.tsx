/** The desktop job form: every section on one page, nothing saved before the last check, and the same saving as the phone. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { Link } from "react-router-dom";
import { address, openDesk } from "./helpers/openDesk";
import { db } from "./helpers/deskDb";

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
const h = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), job: { data: undefined as unknown, isLoading: false, refetch: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => import("./helpers/deskDb"));
vi.mock("@/context/AuthContext", () => ({ useAuth: () => ({ user: { id: "me" }, isAdmin: true, isSuperAdmin: false }) }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => true }));
vi.mock("@/hooks/useJobs", async (real) => ({ ...(await real<object>()), useJob: () => h.job, useCreateJob: () => ({ mutateAsync: h.create, isPending: false }), useUpdateJob: () => ({ mutateAsync: h.update, isPending: false }) }));
vi.mock("@/hooks/useClients", async (real) => ({ ...(await real<object>()), useClients: () => ({ data: [] }) }));
vi.mock("@/lib/featureFlags", () => ({ isFeatureEnabled: () => Promise.resolve(false), isFeatureEnabledSync: () => false, preloadFlags: () => {} }));

let Booking: typeof import("@/features/control/desktop/booking").Booking;
beforeAll(async () => { ({ Booking } = await import("@/features/control/desktop/booking")); }, 60_000);

const saved = {
  id: "j1", org_id: "o1", status: "ready_for_pickup", external_job_number: "AX-1", job_source: "movex", vehicle_reg: "AB12 CDE", vehicle_make: "BMW", vehicle_model: "320d", vehicle_colour: "Blue", vehicle_year: "2021",
  job_date: "2026-12-03", client_id: null, driver_id: null, driver_name: null, total_price: null, pickup_company: "", delivery_company: "",
  ...Object.fromEntries(["pickup", "delivery"].flatMap((s) => [["contact_name", "Sam"], ["contact_phone", "07700 900123"], ["address_line1", "1 Road"], ["city", "Leeds"], ["postcode", "LS1 4AP"]].map(([k, v]) => [`${s}_${k}`, v]))),
};
const page = () => <><Link to="/control/jobs">Jobs</Link><Booking /></>;
const open = (path: string) => openDesk(path, { "/jobs/new": page(), "/jobs/:jobId/edit": page(), "/jobs/:jobId": <p>Job page</p>, "/control/jobs": <p>Jobs page</p> });
const panel = () => screen.getByRole("complementary", { name: "This booking" });
const press = (name: string) => fireEvent.click(within(panel()).getByRole("button", { name }));

beforeEach(() => {
  db.reset(); localStorage.clear(); h.create.mockReset(); h.update.mockReset().mockResolvedValue({});
  h.job = { data: saved, isLoading: false, refetch: vi.fn() };
  db.tables = { user_profiles: [{ auth_user_id: "me", org_id: "o1" }] };
});

describe("the desktop job form", () => {
  it("shows every section at once and says what each still needs", async () => {
    h.job = { data: undefined, isLoading: false, refetch: vi.fn() };
    open("/jobs/new");
    expect(await screen.findByRole("heading", { level: 1, name: "New job" })).toBeInTheDocument();
    for (const name of ["Booking and vehicle", "Collection details", "Delivery details", "Route, price and driver"]) expect(screen.getByRole("region", { name })).toBeVisible();
    expect(within(panel()).getByRole("button", { name: /Collection 6 details needed/ })).toBeInTheDocument();
    expect(within(panel()).getByRole("button", { name: /Price and driver Nothing missing/ })).toBeInTheDocument();
  });

  it("points at everything missing instead of moving on", async () => {
    h.job = { data: undefined, isLoading: false, refetch: vi.fn() };
    open("/jobs/new");
    await screen.findByRole("heading", { level: 1 });
    press("Check details");
    expect(screen.getByText(/^Choose the client for this job/)).toBeInTheDocument();
    expect(screen.getAllByText("Delivery postcode is required").length).toBeGreaterThan(0);
    expect(within(panel()).queryByRole("button", { name: "Create job" })).toBeNull();
    expect(h.create).not.toHaveBeenCalled();
  });

  it("saves a change only after the last check is ticked", async () => {
    open("/jobs/j1/edit");
    expect(await screen.findByRole("heading", { level: 1, name: "Edit AB12 CDE" })).toBeInTheDocument();
    fireEvent.change(document.querySelector("input[name=vehicle_colour]")!, { target: { value: "Red" } });
    press("Check changes");
    expect(await screen.findByRole("heading", { level: 1, name: "Check AB12 CDE before saving" })).toBeInTheDocument();
    expect(screen.getByText("Red")).toBeInTheDocument();
    expect(within(panel()).getByRole("button", { name: "Save changes" })).toBeDisabled();
    fireEvent.click(within(panel()).getByRole("checkbox"));
    press("Save changes");
    await waitFor(() => expect(h.update).toHaveBeenCalledTimes(1));
    expect(h.update.mock.calls[0][0]).toMatchObject({ jobId: "j1", input: { vehicle_colour: "Red", vehicle_reg: "AB12 CDE", total_price: null } });
    expect(await screen.findByText("Job page")).toBeInTheDocument();
  });

  it("going back to change something needs the tick again", async () => {
    open("/jobs/j1/edit");
    await screen.findByRole("heading", { level: 1, name: "Edit AB12 CDE" });
    press("Check changes");
    fireEvent.click(within(panel()).getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Change delivery" }));
    press("Check changes");
    expect(within(panel()).getByRole("checkbox")).not.toBeChecked();
  });

  it("asks before a menu link drops an edit", async () => {
    open("/jobs/j1/edit");
    await screen.findByRole("heading", { level: 1, name: "Edit AB12 CDE" });
    fireEvent.change(document.querySelector("input[name=vehicle_colour]")!, { target: { value: "Red" } });
    fireEvent.click(screen.getByRole("link", { name: "Jobs" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent("Discard unsaved changes?");
    expect(address()).toBe("/jobs/j1/edit");
    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(await screen.findByText("Jobs page")).toBeInTheDocument();
    expect(h.update).not.toHaveBeenCalled();
  });

  it("says when the job couldn't be read, with no empty form to save", async () => {
    h.job = { data: undefined, isLoading: false, refetch: vi.fn() };
    open("/jobs/j1/edit");
    fireEvent.click(await screen.findByRole("button", { name: /try again|retry/i }));
    expect(h.job.refetch).toHaveBeenCalled();
    expect(document.querySelector("form")).toBeNull();
  });
});
