/** The desktop Jobs page: moving through it, acting from it, and what it says when something did not load. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { JobControlRow } from "@/features/control/hooks/useControlJobsData";
import { buildDayPlan, type DayPlan, type PlacedJob, type PlanDriver } from "@/features/control/desktop/dayPlan";
import { assessDriver, bestFit, rankFits } from "@/features/control/desktop/driverFit";

const h = vi.hoisted(() => ({
  desktop: true,
  queues: {} as Record<string, unknown>,
  list: {} as Record<string, unknown>,
  day: {} as Record<string, unknown>,
  attention: {} as Record<string, unknown>,
  glance: {} as Record<string, unknown>,
  listCalls: [] as unknown[][],
  assign: vi.fn(),
  confirm: vi.fn(),
  acknowledge: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({ supabase: { channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }), removeChannel: () => {} } }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => h.desktop }));
vi.mock("@/hooks/useAdminJobQueues", () => ({ useAdminJobQueues: () => h.queues, useAdminJobQueueKpis: () => ({ data: { active: 2, podReview: null, unassigned: 2, stale: 0 } }) }));
vi.mock("@/features/control/hooks/useControlJobsData", () => ({ useControlJobs: (...a: unknown[]) => (h.listCalls.push(a), h.list), useJobsKpis: () => ({ data: undefined, isLoading: false }) }));
vi.mock("@/features/control/desktop/useDayPlan", () => ({ useDayPlan: () => h.day }));
vi.mock("@/features/control/desktop/useDriverFits", () => ({
  useDriverFits: (plan: DayPlan | null, target: PlacedJob | null) => {
    const ranked = plan && target ? rankFits(plan.drivers.map((d) => assessDriver(d, plan, target, { miles: d.id === "sam" ? 5 : 50, minutes: 20 }))) : [];
    return { ranked, best: bestFit(ranked), loading: false, mapsOff: false, driversFailed: false };
  },
}));
vi.mock("@/features/attention/hooks/useAttentionData", () => ({ useAttentionData: () => h.attention }));
vi.mock("@/features/control/desktop/jobs/useJobGlance", () => ({ useJobGlance: (id: string | null) => (id ? h.glance : { data: undefined, isError: false }) }));
vi.mock("@/features/control/hooks/useAssignJobs", () => ({ useAssignJobs: () => ({ mutate: h.assign, isPending: false }) }));
vi.mock("@/hooks/useEvidenceAckRealtime", () => ({ useEvidenceAckRealtime: () => {} }));
vi.mock("@/components/ui/confirm-dialog", () => ({ useConfirm: () => h.confirm }));
vi.mock("@/lib/evidenceAckApi", () => ({ acknowledgeMissingEvidence: h.acknowledge }));
vi.mock("@/features/control/components/AssignDriverModal", () => ({ AssignDriverModal: ({ jobRef }: { jobRef: string }) => <div role="dialog">Choose for {jobRef}</div> }));
vi.mock("@/features/control/components/RunOrderModal", () => ({ RunOrderModal: ({ open }: { open: boolean }) => (open ? <div role="dialog">Run order list</div> : null) }));
vi.mock("@/features/abort/components/AbortQueueSection", () => ({ AbortQueueSection: ({ search }: { search: string }) => <p>Aborts for {search}</p> }));

import { ControlJobs } from "@/features/control/pages/ControlJobs";

const TODAY = "2026-11-20";
const NOW = new Date(`${TODAY}T10:00:00Z`);
const row = (over: Partial<JobControlRow> & { id: string }): JobControlRow => ({
  external_job_number: `JOB-${over.id}`, vehicle_reg: over.id.toUpperCase(), vehicle_make: "Ford", vehicle_model: "Focus", status: "ready_for_pickup",
  driver_id: null, driver_name: null, resolvedDriverName: over.driver_id ? "Sam Reed" : null, pickup_city: "Derby", pickup_postcode: "DE1 1AA",
  delivery_city: "Leeds", delivery_postcode: "LS1 1AA", job_date: TODAY, updated_at: NOW.toISOString(), priority: null, completed_at: null,
  client_company: "Demo Motors", client_name: null, has_pickup_inspection: false, has_delivery_inspection: false, ...over,
} as JobControlRow);
const drivers: PlanDriver[] = [["sam", "Sam Reed", null], ["jo", "Jo Park", null], ["al", "Al Voss", "Licence expired"]]
  .map(([id, name, blockedReason]) => ({ id: id!, name: name!, phone: null, homePostcode: "NG1 1AA", maxDailyMiles: null, blockedReason }));

function set(rows: JobControlRow[], times: Record<string, string> = {}) {
  const pick = (f: (r: JobControlRow) => boolean) => rows.filter(f);
  const active = (r: JobControlRow) => !["pod_ready", "completed", "cancelled"].includes(r.status);
  h.queues = {
    data: {
      needsAttention: [], unassigned: pick((r) => active(r) && !r.driver_id), inProgress: pick((r) => active(r) && !!r.driver_id), review: pick((r) => r.status === "pod_ready"),
      completed: pick((r) => r.status === "completed"), missingEvidence: pick((r) => r.status === "completed" && !r.has_delivery_inspection), truncated: false,
    },
    isLoading: false, isError: false, refetch: vi.fn(),
  };
  h.list = { data: rows, isLoading: false, isError: false, refetch: vi.fn() };
  const plan = buildDayPlan({
    today: TODAY, now: NOW, drivers,
    jobs: rows.map((r) => ({
      id: r.id, ref: r.id, reg: r.vehicle_reg, vehicle: "", status: r.status, driverId: r.driver_id, driverName: r.resolvedDriverName, pickupCity: r.pickup_city, pickupPostcode: r.pickup_postcode,
      deliveryCity: r.delivery_city, deliveryPostcode: r.delivery_postcode, jobDate: r.job_date, collectFrom: times[r.id] ?? null, collectTo: null, deliverBy: null, routeMinutes: 90, routeMiles: 75,
      collectedAt: null, deliveredAt: null, updatedAt: r.updated_at,
    })),
  });
  h.day = { plan, now: NOW, staleIds: new Set(), isLoading: false, isError: false, failing: false, driversChecked: true, driversFailed: false, refetch: vi.fn() };
}

const Where = () => { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search}</output>; };
function open(path = "/control/jobs") {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}><Where /><Routes><Route path="/control/jobs" element={<ControlJobs />} /><Route path="*" element={null} /></Routes></MemoryRouter>
    </QueryClientProvider>,
  );
}
const where = () => screen.getByTestId("where").textContent;
const panel = () => within(screen.getByRole("complementary"));
const line = (id: string) => document.querySelector<HTMLElement>(`[data-job="${id}"]`)!;
const shown = () => [...document.querySelectorAll<HTMLElement>("[data-job]")].map((r) => r.dataset.job);
const current = () => document.querySelector<HTMLElement>("[data-job][aria-current]")?.dataset.job;

// The app-wide stale rule reads the clock itself.
beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterAll(() => void vi.useRealTimers());
beforeEach(() => {
  h.desktop = true;
  h.listCalls = [];
  h.assign.mockReset();
  h.confirm.mockReset();
  h.acknowledge.mockReset().mockResolvedValue(undefined);
  h.attention = { data: { exceptions: [] }, isLoading: false, isError: false, refetch: vi.fn() };
  h.glance = { data: { collectedAt: null, deliveredAt: null, routeMiles: 75, signed: null, price: 120, guide: 100 }, isError: false, refetch: vi.fn() };
  set([row({ id: "ab1" }), row({ id: "cd2" }), row({ id: "ef3", driver_id: "sam", pickup_city: "York" })], { ab1: "13:00", cd2: "16:00" });
});

describe("desktop Jobs", () => {
  it("keeps the phone layout below desktop width", () => {
    h.desktop = false;
    open();
    expect(screen.getByText("Triage, dispatch and progress jobs")).toBeInTheDocument();
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
  });

  it("opens on the most urgent job, and shows another when its row is clicked", async () => {
    open();
    expect(shown()).toEqual(["ab1", "cd2", "ef3"]);
    expect(screen.getByRole("heading", { name: "Needs you" })).toBeInTheDocument();
    expect(panel().getByText("AB1 has no driver")).toBeInTheDocument();
    fireEvent.click(line("ef3"));
    expect(current()).toBe("ef3");
    expect(panel().getByText("EF3 is booked in")).toBeInTheDocument();
    expect(where()).toBe("/control/jobs"); // choosing a job does not leave the list
    expect(panel().getByRole("link", { name: "Open" })).toHaveAttribute("href", "/jobs/ef3?from=%2Fcontrol%2Fjobs");
    expect(await panel().findByText("£20.00 above the guide.")).toBeInTheDocument();
  });

  it("shows the maker's logo in the list and the side panel", () => {
    set([row({ id: "ab1", vehicle_make: "Audi", vehicle_model: "A4" })], { ab1: "13:00" });
    open();
    expect(line("ab1").querySelector("img")).toBeTruthy();
    expect(panel().getByTestId("vehicle-brand-badge").querySelector("img")).toBeTruthy();
  });

  it("moves with the arrow keys, and Enter's link opens the job", () => {
    open();
    fireEvent.click(line("ab1"));
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(current()).toBe("cd2");
    expect(document.activeElement).toBe(within(line("cd2")).getByRole("link"));
    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(current()).toBe("ef3");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" }); // already at the end
    expect(current()).toBe("ef3");
    // A mouse click on the plate only selects. The keyboard's click (detail 0) opens.
    fireEvent.click(within(line("ab1")).getByRole("link"), { detail: 1 });
    expect(where()).toBe("/control/jobs");
    fireEvent.click(within(line("ab1")).getByRole("link"), { detail: 0 });
    expect(where()).toBe("/jobs/ab1?from=%2Fcontrol%2Fjobs");
  });

  it("filters what is loaded, then keeps the filter in the address and the way back", async () => {
    open("/control/jobs?view=active");
    fireEvent.change(screen.getByLabelText("Filter these jobs"), { target: { value: "york" } });
    expect(shown()).toEqual(["ef3"]);
    expect(h.listCalls.every(([f]) => (f as { search: string }).search === "")).toBe(true); // no request for each letter
    await waitFor(() => expect(where()).toBe("/control/jobs?view=active&search=york"));
    expect(panel().getByRole("link", { name: "Open" })).toHaveAttribute("href", `/jobs/ef3?from=${encodeURIComponent("/control/jobs?view=active&search=york")}`);
    fireEvent.change(screen.getByLabelText("Filter these jobs"), { target: { value: "nothing" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear the filter" }));
    expect(shown()).toHaveLength(3);
  });

  it("only reads the list for list views, and can sort it", () => {
    const first = open();
    expect(h.listCalls.at(-1)?.[1]).toBe(false);
    first.unmount();
    open("/control/jobs?status=completed"); // an old link
    expect(where()).toBe("/control/jobs?view=completed");
    expect(h.listCalls.at(-1)).toEqual([{ search: "", status: "completed", sort: "updated" }, true]);
    fireEvent.click(screen.getByRole("button", { name: "By last update" }));
    expect(h.listCalls.at(-1)?.[0]).toMatchObject({ sort: "date" });
  });

  it("suggests a driver without assigning, and offers the usual list", async () => {
    open();
    expect(await panel().findByText("Give AB1 to Sam Reed")).toBeInTheDocument();
    expect(h.assign).not.toHaveBeenCalled();
    fireEvent.click(panel().getByRole("button", { name: "Assign Sam" }));
    expect(h.assign.mock.calls[0][0]).toEqual({ jobs: [{ id: "ab1", reg: "AB1" }], driver: { id: "sam", name: "Sam Reed" } });
    fireEvent.click(panel().getByRole("button", { name: "Choose someone else" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Choose for AB1");
  });

  it("gives several jobs to one driver in collection order, and rules out drivers who can't", () => {
    open();
    expect(within(line("ef3")).queryByRole("checkbox")).not.toBeInTheDocument(); // it has a driver
    fireEvent.click(within(line("cd2")).getByRole("checkbox"));
    fireEvent.click(line("ab1"));
    fireEvent.keyDown(document.activeElement!, { key: "x" });
    expect(panel().getByText("Give 2 jobs to one driver")).toBeInTheDocument();
    expect(panel().getByRole("radio", { name: /Al Voss/ })).toBeDisabled();
    fireEvent.click(panel().getByRole("radio", { name: /Jo Park/ }));
    fireEvent.click(panel().getByRole("button", { name: "Give 2 jobs to Jo" }));
    expect(h.assign.mock.calls[0][0]).toEqual({ jobs: [{ id: "ab1", reg: "AB1" }, { id: "cd2", reg: "CD2" }], driver: { id: "jo", name: "Jo Park" } });
    fireEvent.click(panel().getByRole("button", { name: "Clear" }));
    expect(panel().queryByText("Give 2 jobs to one driver")).not.toBeInTheDocument();
  });

  it("does not pick a driver for jobs that overlap", () => {
    set([row({ id: "ab1" }), row({ id: "cd2" })], { ab1: "13:00", cd2: "13:30" });
    open();
    for (const id of ["ab1", "cd2"]) fireEvent.click(within(line(id)).getByRole("checkbox"));
    expect(panel().getByText(/one driver can't do both on time/)).toBeInTheDocument();
    expect(panel().getByRole("button", { name: "Choose a driver" })).toBeDisabled();
  });

  it("asks before marking missing evidence as resolved", async () => {
    set([row({ id: "ab1", status: "completed", driver_id: "sam", completed_at: `${TODAY}T09:00:00Z`, has_pickup_inspection: true })]);
    h.confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    open("/control/jobs?view=evidence");
    expect(panel().getByText("The delivery inspection is missing")).toBeInTheDocument();
    fireEvent.click(panel().getByRole("button", { name: "Mark as resolved" }));
    await waitFor(() => expect(h.confirm).toHaveBeenCalledTimes(1));
    expect(h.acknowledge).not.toHaveBeenCalled();
    fireEvent.click(panel().getByRole("button", { name: "Mark as resolved" }));
    await waitFor(() => expect(h.acknowledge).toHaveBeenCalledWith("ab1"));
  });

  it("sends a delivered job to POD review and shows who has not signed", async () => {
    set([row({ id: "ab1", status: "pod_ready", driver_id: "sam", has_pickup_inspection: true, has_delivery_inspection: true })]);
    h.glance = { ...h.glance, data: { ...(h.glance.data as object), signed: { driver: true, customer: false }, price: null, guide: null } };
    open();
    expect(await panel().findByText("The customer hasn't signed at delivery")).toBeInTheDocument();
    expect(panel().getByRole("link", { name: "Review POD" })).toHaveAttribute("href", "/jobs/ab1/pod?from=%2Fcontrol%2Fjobs");
    expect(panel().getByRole("link", { name: "Not set" })).toBeInTheDocument(); // no price is never £0.00
    expect(panel().getByText("Not known")).toBeInTheDocument();
    expect(panel().getAllByText("Time not known")).toHaveLength(2);
  });

  it("says what is missing when the plan or the checks did not load", () => {
    h.day = { ...h.day, plan: null, isError: true };
    h.attention = { ...h.attention, data: undefined, isError: true };
    open();
    const alerts = screen.getAllByRole("alert").map((a) => a.textContent);
    expect(alerts[0]).toMatch(/plan couldn't be loaded, so arrival times and lateness are missing/);
    expect(alerts[1]).toMatch(/Some checks couldn't be loaded/);
    expect(shown()).toHaveLength(3);
    expect(panel().getByText("Today's plan hasn't loaded, so there is no suggestion.")).toBeInTheDocument();
    fireEvent.click(panel().getByRole("button", { name: "Choose a driver" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Choose for JOB-ab1");
  });

  it("never turns a failed load into an empty or all clear page", () => {
    h.queues = { data: undefined, isLoading: false, isError: true, refetch: vi.fn() };
    const failed = open();
    expect(screen.getByText("Unable to load jobs")).toBeInTheDocument();
    failed.unmount();
    set([]);
    h.attention = { ...h.attention, data: undefined, isError: true };
    open("/control/jobs?view=attention");
    expect(screen.queryByText("Nothing needs you right now.")).not.toBeInTheDocument();
    expect(screen.getByText("Nothing found in the checks that loaded.")).toBeInTheDocument();
  });

  it("shows the views with only the counts that are known", () => {
    open();
    const views = within(screen.getByRole("navigation", { name: "Job views" }));
    expect(views.getByRole("link", { name: "Unassigned 2" })).toHaveAttribute("href", "/control/jobs?view=unassigned");
    expect(views.getByRole("link", { name: "POD review" })).toBeInTheDocument(); // that count failed to load
    expect(views.getByRole("link", { name: "Current jobs" })).toHaveAttribute("aria-current", "true");
  });

  it("keeps the Aborts list and run order", () => {
    open("/control/jobs?view=aborts&search=bmw");
    expect(screen.getByText("Aborts for bmw")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Run order" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("Run order list");
  });
});
