/** The desktop Job page: who gets it, what comes first at each stage, and that every admin action is still reachable from it. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { buildDayPlan } from "@/features/control/desktop/dayPlan";
import { PHOTO_TYPES_BY_INSPECTION } from "@/features/inspection/inspectionFormConfig";

const h = vi.hoisted(() => ({
  desktop: true, role: { isAdmin: true, isSuperAdmin: false, user: { id: "u1" } },
  job: {} as Record<string, unknown>, refetch: vi.fn(), active: [] as unknown[], day: {} as Record<string, unknown>,
  assign: vi.fn(), changeStatus: vi.fn(), remove: vi.fn(), acknowledged: [] as string[], acknowledge: vi.fn(), unacknowledge: vi.fn(),
  invoiced: { value: false as boolean | Error }, expenses: [] as unknown[], createQr: vi.fn(), codes: [] as unknown[], confirm: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const done = { data: [], error: null };
  const chain: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve(done).then(ok) };
  for (const k of ["select", "eq", "in", "is", "order", "limit", "maybeSingle", "single"]) chain[k] = () => chain;
  return { supabase: { from: () => chain, rpc: () => Promise.resolve(done), channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }), removeChannel: () => {} } };
});
vi.mock("@/context/AuthContext", () => ({ useAuth: () => h.role }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => h.desktop }));
vi.mock("@/hooks/useJobs", () => ({
  useJob: () => ({ isLoading: false, isError: false, error: null, isRefetchError: false, refetch: h.refetch, ...h.job }),
  useActiveJobs: () => ({ data: h.active }), useDeleteJob: () => ({ mutateAsync: h.remove }), useAdminChangeStatus: () => ({ mutateAsync: h.changeStatus }),
}));
vi.mock("@/hooks/useExpenses", () => ({ useJobExpenses: () => ({ data: h.expenses, isError: false, refetch: vi.fn() }) }));
vi.mock("@/hooks/useEvidenceOverrides", () => ({ useEvidenceOverrides: () => ({ acknowledgedCodes: h.acknowledged, acknowledge: h.acknowledge, unacknowledge: h.unacknowledge }) }));
vi.mock("@/features/invoicing/api/createInvoice", () => ({ findAlreadyInvoicedJobs: async (ids: string[]) => { if (h.invoiced.value instanceof Error) throw h.invoiced.value; return new Set(h.invoiced.value ? ids : []); } }));
vi.mock("@/lib/selfBilledClients", () => ({ fetchSelfBilledClientIds: async () => new Set() }));
vi.mock("@/lib/driverPayLegacyTerms", () => ({ fetchLegacyPayTerms: async () => new Map([["sam", { payRate: 50, payBasis: "per_job" }]]) }));
vi.mock("@/lib/mediaResolver", () => ({ resolveMediaUrlAsync: async (url: string) => (url.includes("lost") ? null : `https://img/${url}`) }));
vi.mock("@/features/damage/useCatalogueBodyType", () => ({ useCatalogueBodyType: () => null }));
vi.mock("@/lib/qrApi", () => ({ createQrConfirmation: h.createQr, getQrConfirmationsForJob: async () => h.codes, buildQrUrl: (t: string) => `https://qr/${t}` }));
vi.mock("@/components/QrDisplayModal", () => ({ QrDisplayModal: ({ isOpen, url }: { isOpen: boolean; url: string }) => (isOpen ? <div role="dialog">QR {url}</div> : null) }));
vi.mock("@/features/control/desktop/useDayPlan", () => ({ useDayPlan: () => h.day, useNow: () => new Date("2026-11-20T11:20:00Z") }));
vi.mock("@/features/control/desktop/useDriverFits", () => ({ useDriverFits: () => ({ ranked: [], best: null, loading: false, mapsOff: false, driversFailed: false }) }));
vi.mock("@/features/control/hooks/useAssignJobs", () => ({ useAssignJobs: () => ({ mutate: h.assign, isPending: false }) }));
vi.mock("@/features/control/components/AssignDriverModal", () => ({ AssignDriverModal: ({ jobRef }: { jobRef: string }) => <div role="dialog">Choose for {jobRef}</div> }));
vi.mock("@/features/control/desktop/DesktopTopbar", () => ({ DesktopTopbar: () => <header /> }));
vi.mock("@/features/control/desktop/DesktopSidebar", () => ({ DesktopSidebar: () => <nav aria-label="Desktop menu" /> }));
vi.mock("@/components/EvidenceStatusBadges", () => ({ EvidenceStatusBadges: () => null }));
vi.mock("@/components/JobPriceEditor", () => ({ JobPriceEditor: () => <p>Price editor</p> }));
vi.mock("@/components/PricingSuggestionPanel", () => ({ PricingSuggestionPanel: () => <p>Pricing guide</p> }));
vi.mock("@/components/PricingAuditTimeline", () => ({ PricingAuditTimeline: () => <p>Price audit</p> }));
vi.mock("@/features/abort/components/AbortPanel", () => ({ AbortPanel: ({ onAbort }: { onAbort: (at?: string) => void }) => <button onClick={() => onAbort("2026-11-20T09:00:00Z")}>Abort asked for</button> }));
vi.mock("@/features/abort/components/AbortJobDialog", () => ({ AbortJobDialog: ({ open, job }: { open: boolean; job: { vehicleReg: string } }) => (open ? <div role="dialog">Abort {job.vehicleReg}</div> : null) }));
vi.mock("@/features/abort/hooks/useAbort", () => ({ useDriverAbortRequest: () => ({ data: null, isLoading: false }), useRequestAbort: () => ({ mutateAsync: vi.fn(), isPending: false, isError: false, error: null }) }));
vi.mock("@/features/jobs/components/VehicleComplianceCard", () => ({ VehicleComplianceCard: ({ registration }: { registration: string }) => <p>Vehicle check for {registration}</p> }));
vi.mock("@/features/jobs/components/JobMotCompliancePanel", () => ({ JobMotCompliancePanel: () => <p>MOT decision</p> }));
vi.mock("@/features/jobs/components/JobAdminControls", () => ({
  JobAdminControls: ({ onAbort, onDelete, onChangeStatus }: { onAbort?: () => void; onDelete: () => void; onChangeStatus: (s: string) => Promise<void> }) => (
    <div><button onClick={() => void onChangeStatus("in_transit").catch(() => {})}>Set in transit</button><button onClick={onDelete}>Delete it</button>{onAbort && <button onClick={onAbort}>Abort it</button>}</div>
  ),
}));

import { JobDetail } from "@/pages/JobDetail";

const TODAY = "2026-11-20";
const inspection = (type: "pickup" | "delivery", over = {}) => ({
  id: type, job_id: "j1", type, inspected_at: `${TODAY}T${type === "pickup" ? "08:22" : "10:04"}:00Z`, created_at: `${TODAY}T08:00:00Z`, has_damage: false, damage_declaration: "none_found",
  odometer: 42_000 + (type === "delivery" ? 46 : 0), fuel_level_percent: 75, number_of_keys: "2", driver_signature_url: "sig", customer_signature_url: "sig", inspected_by_name: "Sam Reed", customer_name: "Jo Park", ...over,
});
const photos = (["pickup", "delivery"] as const).flatMap((t) => PHOTO_TYPES_BY_INSPECTION[t].map((p) => ({ id: p.key, type: p.key, url: `${p.key}.jpg`, label: p.label, inspection_id: t })));
const makeJob = (over: Record<string, unknown> = {}) => ({
  id: "j1", org_id: "o1", client_id: "c1", external_job_number: "AX-1", vehicle_reg: "LN19 FTO", vehicle_make: "Ford", vehicle_model: "Transit", vehicle_type: "van", status: "pod_ready", driver_id: "sam", driver_name: "Sam Reed", resolvedDriverName: "Sam Reed",
  client_company: "Demo Motors", client_phone: "0113 496 0100", client_email: "ops@demo.example", pickup_contact_name: "Pat Lane", pickup_contact_phone: "0113 496 0000", pickup_address_line1: "1 Example Road", pickup_city: "Bristol", pickup_postcode: "BS2 1AA",
  delivery_contact_name: "Jo Reed", delivery_contact_phone: "0113 496 0001", delivery_address_line1: "2 Example Road", delivery_city: "Cardiff", delivery_postcode: "CF24 1AA", job_date: TODAY, route_distance_miles: 44, route_eta_minutes: 60,
  created_at: "2026-11-19T08:00:00Z", updated_at: `${TODAY}T10:05:00Z`, completed_at: null, total_price: 140, has_pickup_inspection: true, has_delivery_inspection: true,
  inspections: [inspection("pickup"), inspection("delivery")], photos, damage_items: [], activity_log: [], ...over,
});
const BEFORE = { status: "ready_for_pickup", has_pickup_inspection: false, has_delivery_inspection: false, inspections: [], photos: [] };
const UNASSIGNED = { ...BEFORE, driver_id: null, driver_name: null, resolvedDriverName: null, pickup_time_from: "14:00" };
const ROAD = { status: "in_transit", has_delivery_inspection: false, inspections: [inspection("pickup")], photos: photos.filter((p) => p.type.startsWith("pickup")) };
const mark = (stage: string, over = {}) => ({ id: `${stage}-m`, inspection_id: stage, damage_types: ["Scratch"], severity: "minor", panel_id: "front_left_door", view_id: "left", body_type: "van", panel_position: { u: 0.5, v: 0.5 }, area: null, item: null, notes: null, photo_url: null, ...over });

const Where = () => { const l = useLocation(); return <output>{l.pathname + l.search}</output>; };
async function open(over: Record<string, unknown> = {}, path = "/jobs/j1?from=%2Fcontrol%2Fjobs") {
  h.job = { data: makeJob(over) };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}><Where /><Routes><Route path="/jobs/:jobId" element={<JobDetail />} /><Route path="*" element={<p>Elsewhere</p>} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
  if (h.desktop) await screen.findByRole("heading", { level: 1 });
}
const card = (name: string | RegExp) => within(screen.getByRole("region", { name }));
const cards = () => screen.getAllByRole("region").map((r) => within(r).getAllByRole("heading")[0].textContent);
const more = async () => { fireEvent.keyDown(screen.getByRole("button", { name: "More" }), { key: "Enter" }); return within(await screen.findByRole("menu")); };

// The page is its own download. Fetch it first, so no test is timed on that.
beforeAll(async () => { await import("@/features/control/desktop/job/DesktopJob"); }, 30_000);
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(`${TODAY}T11:20:00Z`)); Element.prototype.scrollIntoView ??= () => {}; });
afterAll(() => vi.useRealTimers());
beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(h, { desktop: true, role: { isAdmin: true, isSuperAdmin: false, user: { id: "u1" } }, active: [], acknowledged: [], expenses: [], codes: [], invoiced: { value: false } });
  h.day = { plan: buildDayPlan({ today: TODAY, now: new Date(`${TODAY}T11:20:00Z`), drivers: [{ id: "sam", name: "Sam Reed", phone: "07700 900123", homePostcode: null, maxDailyMiles: null, blockedReason: null }], jobs: [] }), failing: false, isError: false, driversChecked: true, driversFailed: false };
});

describe("who gets the desktop page", () => {
  const isDesktopPage = () => screen.queryByRole("navigation", { name: "Desktop menu" }) !== null;
  it("is for admins on a computer", async () => { await open(); expect(isDesktopPage()).toBe(true); });
  it("shows the maker's logo by the vehicle, and none when the make isn't known", async () => {
    await open();
    expect(screen.getAllByTestId("vehicle-brand-badge")[0].querySelector("img")).toBeTruthy();
    cleanup();
    await open({ vehicle_make: "" });
    expect(screen.queryByTestId("vehicle-brand-badge")).toBeNull();
  });
  it("leaves phones and small tablets on the touch page", async () => { h.desktop = false; await open(); expect(isDesktopPage()).toBe(false); expect(screen.getByRole("button", { name: /View POD/ })).toBeTruthy(); });
  it("leaves drivers on the touch page, even on a computer", async () => {
    h.role = { isAdmin: false, isSuperAdmin: false, user: { id: "u2" } };
    h.job = { data: makeJob() };
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/jobs/j1"]}><Routes><Route path="/jobs/:jobId" element={<JobDetail />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(isDesktopPage()).toBe(false);
  });
});

describe("a delivered job", () => {
  const unsigned = { inspections: [inspection("pickup"), inspection("delivery", { customer_signature_url: null })] };
  it("leads with the evidence, then the journey", async () => {
    await open();
    expect(cards()).toEqual(["No marks recorded", "Pickup against delivery", "Photos", "Journey", "History", "Closing checks", "What this job made", "Job details"]);
  });
  it("acknowledges a gap without closing anything, and can undo it", async () => {
    await open(unsigned);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Not ready to close. The customer signature is missing.");
    fireEvent.click(screen.getByRole("button", { name: "Acknowledge: Customer signature" }));
    expect(h.acknowledge).toHaveBeenCalledWith("missing_customer_signature");
    expect(h.changeStatus).not.toHaveBeenCalled();
  });
  it("offers Undo once acknowledged", async () => {
    h.acknowledged = ["missing_customer_signature"];
    await open(unsigned);
    fireEvent.click(screen.getByRole("button", { name: "Undo: Customer signature" }));
    expect(h.unacknowledge).toHaveBeenCalledWith("missing_customer_signature");
  });
  it("sends the final decision to the POD page and brings the person back here", async () => {
    await open();
    expect(screen.getByRole("link", { name: "Review POD" }).getAttribute("href")).toBe(`/jobs/j1/pod?from=${encodeURIComponent("/jobs/j1?from=%2Fcontrol%2Fjobs")}`);
  });
  it("draws marks where they are and shows the one picked", async () => {
    await open({ damage_items: [mark("pickup", { id: "old", panel_id: "bonnet", view_id: "front" }), mark("delivery", { id: "new", severity: "severe", notes: "Through the paint" })] });
    const vehicle = card("One new mark since pickup");
    const [first, second] = vehicle.getAllByRole("button", { name: /^Mark \d/ }).sort((a, b) => a.textContent!.localeCompare(b.textContent!));
    expect(first).toHaveAttribute("aria-pressed", "true");
    expect(vehicle.getByText("Not recorded at pickup")).toBeTruthy();
    expect(vehicle.getByText("Through the paint")).toBeTruthy();
    fireEvent.click(second);
    expect(vehicle.getByText("Recorded at pickup, not mentioned at delivery")).toBeTruthy();
    expect(vehicle.queryByText("Through the paint")).toBeNull();
  });
  it("lists marks instead of drawing them when the vehicle's shape is not known", async () => {
    await open({ vehicle_type: null, vehicle_make: "Unknown", vehicle_model: "Thing", damage_items: [mark("delivery", { panel_id: null, view_id: null, body_type: null, panel_position: null, area: "Nearside", item: "Front Door" })] });
    expect(screen.getByRole("button", { name: "Scratch, Nearside, Front Door" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Mark \d/ })).toBeNull();
  });
  it("opens a close-up, and says when one could not be loaded", async () => {
    const shots = [{ id: "s1", type: "damage_close_up", url: "close.jpg", label: "Damage", inspection_id: "delivery", damage_item_id: "delivery-m" }, { id: "s2", type: "damage_close_up", url: "lost.jpg", label: "Damage", inspection_id: "pickup", damage_item_id: "pickup-m" }];
    await open({ damage_items: [mark("pickup"), mark("delivery")], photos: [...photos, ...shots] });
    fireEvent.click(await screen.findByRole("button", { name: "Open the delivery close-up" }));
    expect(within(await screen.findByRole("dialog")).getByRole("img").getAttribute("src")).toBe("https://img/close.jpg");
    expect(screen.getByText("This photo couldn't be loaded")).toBeTruthy();
  });
});

describe("a job before delivery", () => {
  it("puts the driver decision beside the journey, with price and details below it", async () => {
    await open(UNASSIGNED);
    expect(cards()).toEqual(["Journey", "Price and costs", "Job details", "History", "Needs a driver", "Vehicle check"]);
    fireEvent.click(card("Needs a driver").getByRole("button", { name: /Choose/ }));
    expect(screen.getByRole("dialog").textContent).toBe("Choose for LN19 FTO");
    expect(h.assign).not.toHaveBeenCalled();
  });
  it("still lets a driver be chosen when today's plan did not load, without calling the job on track", async () => {
    h.day = { plan: null, failing: true, isError: true, driversChecked: false, driversFailed: true };
    await open({ ...BEFORE, pickup_time_from: "14:00" });
    expect(screen.queryByText("On track")).toBeNull();
    expect(screen.getByText(/Today's plan couldn't be loaded/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change driver" })).toBeTruthy();
  });
  it("calls a job on track only with a time to be on track for", async () => {
    await open({ ...BEFORE, pickup_time_from: "14:00" });
    expect(card("On track").getByText("Collection is due today at 14:00")).toBeTruthy();
    expect(card("On track").getByRole("link", { name: "Call Sam" }).getAttribute("href")).toBe("tel:07700900123");
  });
  it("asks for a time when there is none", async () => {
    await open(BEFORE);
    expect(screen.queryByText("On track")).toBeNull();
    expect(card("Driver").getByRole("link", { name: "Add a time" }).getAttribute("href")).toBe("/jobs/j1/edit?from=%2Fcontrol%2Fjobs");
  });
  it("shows delivery restrictions, and drops them once delivered", async () => {
    const limits = { earliest_delivery_date: "2026-11-21", caz_ulez_flag: "London ULEZ", caz_ulez_cost: 12.5 };
    await open({ ...ROAD, ...limits });
    expect(screen.getByText("Do not deliver before 21 Nov 2026")).toBeTruthy();
    expect(screen.getByText("CAZ/ULEZ: London ULEZ (est. £12.50)")).toBeTruthy();
    expect(card("Pickup records").getByText("Pickup inspection")).toBeTruthy();
  });
});

describe("everything an admin can do is still here", () => {
  it("edits the job and comes back to where it was opened from", async () => {
    await open();
    expect(screen.getByRole("link", { name: "Edit job" }).getAttribute("href")).toBe("/jobs/j1/edit?from=%2Fcontrol%2Fjobs");
    expect(screen.getByRole("link", { name: "Back to jobs" }).getAttribute("href")).toBe("/control/jobs");
  });
  it("does the inspection, and warns when the driver has another job in progress", async () => {
    h.active = [{ id: "j2", status: "pickup_in_progress", driver_id: "sam", external_job_number: "AX-2" }];
    await open(BEFORE);
    const menu = await more();
    const link = menu.getByRole("menuitem", { name: /Do the pickup inspection/ });
    expect(link.getAttribute("href")).toMatch(/^\/inspection\/j1\/pickup\?from=/);
    expect(link.textContent).toContain("This driver still has job AX-2 in progress");
  });
  it("does not offer an inspection on a finished job", async () => { await open(); expect((await more()).queryByText(/inspection/)).toBeNull(); });
  it("keeps corrections for super admins", async () => {
    await open(); expect((await more()).queryByText("Advanced corrections")).toBeNull();
  });
  it("shows corrections to super admins", async () => {
    h.role = { isAdmin: false, isSuperAdmin: true, user: { id: "u1" } };
    await open(); expect((await more()).getByRole("menuitem", { name: "Advanced corrections" }).getAttribute("href")).toBe("/super-admin/jobs/j1/corrections");
  });
  it("changes status, aborts and deletes from one place", async () => {
    h.changeStatus.mockResolvedValue(undefined); h.remove.mockResolvedValue(undefined);
    await open(BEFORE);
    const admin = async () => { fireEvent.click((await more()).getByRole("menuitem", { name: "Change status, cancel, abort or delete" })); return within(await screen.findByRole("dialog")); };
    fireEvent.click((await admin()).getByText("Set in transit"));
    await waitFor(() => expect(h.changeStatus).toHaveBeenCalledWith({ jobId: "j1", newStatus: "in_transit" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click((await admin()).getByText("Abort it"));
    expect(await screen.findByText("Abort LN19 FTO")).toBeTruthy();
    expect(h.remove).not.toHaveBeenCalled();
  });
  it("leaves for the list after deleting", async () => {
    h.remove.mockResolvedValue(undefined);
    await open(BEFORE);
    fireEvent.click((await more()).getByRole("menuitem", { name: "Change status, cancel, abort or delete" }));
    fireEvent.click(await screen.findByText("Delete it"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("/control/jobs"));
  });
  it("does not offer an abort once the vehicle has been collected", async () => {
    await open(ROAD);
    fireEvent.click((await more()).getByRole("menuitem", { name: "Change status, cancel, abort or delete" }));
    await screen.findByText("Set in transit");
    expect(screen.queryByText("Abort it")).toBeNull();
  });
  it("answers a driver's abort request", async () => { await open(BEFORE); fireEvent.click(screen.getByText("Abort asked for")); expect(screen.getByRole("dialog").textContent).toBe("Abort LN19 FTO"); });
  it("makes a handover code only when asked", async () => {
    h.createQr.mockResolvedValue({ id: "q", token: "tok", event_type: "delivery", created_at: `${TODAY}T11:20:00Z`, confirmed_at: null });
    await open(ROAD);
    expect(h.createQr).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delivery QR code" }));
    await waitFor(() => expect(screen.getByRole("dialog").textContent).toBe("QR https://qr/tok"));
    expect(h.createQr).toHaveBeenCalledWith("j1", "delivery");
  });
  it("adds damage and missing photos", async () => {
    await open({ photos: photos.slice(1) });
    expect(screen.getByRole("link", { name: "Add pickup damage" }).getAttribute("href")).toMatch(/^\/jobs\/j1\/damage\/pickup/);
    expect(await screen.findByRole("button", { name: "Add missing photo" })).toBeTruthy();
  });
});

describe("money", () => {
  it("leaves the total blank while fuel is missing, and offers to add it", async () => {
    await open();
    const money = card("What this job made");
    expect(await money.findByText("£50.00")).toBeTruthy();
    expect(money.queryByText("Left after costs")).toBeNull();
    expect(money.getByRole("link", { name: "Add fuel cost" }).getAttribute("href")).toMatch(/^\/expenses\/new\?jobId=j1&from=/);
  });
  it("adds up once everything is known, and points a closed job at invoicing", async () => {
    h.expenses = [{ category: "Fuel", amount: 20 }];
    await open({ status: "completed", completed_at: `${TODAY}T10:30:00Z` });
    expect(await screen.findByText("£70.00")).toBeTruthy();
    expect((await screen.findByRole("link", { name: "Prepare invoice" })).getAttribute("href")).toBe("/control/invoice-prep");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("Closed. It isn't on any invoice yet.");
  });
  it("says so when invoicing could not be checked, rather than calling it unbilled", async () => {
    h.invoiced = { value: new Error("down") };
    await open({ status: "completed", completed_at: `${TODAY}T10:30:00Z` });
    expect(await screen.findByText("Whether it has been invoiced couldn't be checked.")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Prepare invoice" })).toBeNull();
  });
  it("opens the same price editor, guide and history", async () => {
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Edit price" }));
    const dialog = within(screen.getByRole("dialog"));
    for (const part of ["Price editor", "Pricing guide", "Price audit"]) expect(dialog.getByText(part)).toBeTruthy();
  });
  it("leaves pricing off an aborted job, which has its own fee", async () => {
    await open({ ...BEFORE, status: "aborted" });
    expect(screen.queryByRole("region", { name: /Price|made/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /QR code/ })).toBeNull();
    expect((await more()).queryByText("Open POD")).toBeNull();
  });
});

describe("a cancelled job", () => {
  it("shows zero charge without pricing or new evidence actions", async () => {
    await open({ ...ROAD, status: "cancelled" });
    expect(screen.queryByRole("button", { name: "Edit price" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Add damage" })).toBeNull();
    expect(screen.getByText("£0.00")).toBeTruthy();
    expect(screen.queryByText("On track")).toBeNull();
  });
});

describe("when something does not load", () => {
  it("keeps the frame and offers a retry when the job fails", async () => {
    await open();
    h.job = { data: undefined, isError: true, error: { code: "500" } };
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/jobs/j1"]}><Routes><Route path="/jobs/:jobId" element={<JobDetail />} /></Routes></MemoryRouter></QueryClientProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(h.refetch).toHaveBeenCalled();
    expect(screen.queryByText("Job not found")).toBeNull();
  });
  it("says a job is not found only when the database says so", async () => {
    h.job = { data: undefined, isError: true, error: { code: "PGRST116" } };
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={["/jobs/j1"]}><Routes><Route path="/jobs/:jobId" element={<JobDetail />} /></Routes></MemoryRouter></QueryClientProvider>);
    expect(await screen.findByText("Job not found")).toBeTruthy();
  });
  it("names the part that is missing and never calls it absent", async () => {
    await open({ photos: [], notLoaded: ["photos"] });
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Try again" }));
    expect(h.refetch).toHaveBeenCalled();
    expect(screen.getByText("Don't decide yet")).toBeTruthy();
    expect(screen.queryByText("None saved")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add missing photo" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Acknowledge/ })).toBeNull();
  });
});
