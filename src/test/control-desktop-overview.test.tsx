/**
 * The desktop Command Center: what it shows, and the guards around the one
 * thing it can change (giving a job to a driver).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { buildDayPlan, type PlanDriver, type PlanJob } from "@/features/control/desktop/dayPlan";
import { assessDriver, bestFit, rankFits } from "@/features/control/desktop/driverFit";
import type { DayPlan, PlacedJob } from "@/features/control/desktop/dayPlan";

const h = vi.hoisted(() => ({
  desktop: true,
  onAck: undefined as undefined | ((event: { eventType: string }) => void),
  off: vi.fn(),
  day: {} as Record<string, unknown>,
  attention: {} as Record<string, unknown>,
  updates: [] as { values: unknown; filters: unknown[][] }[],
  results: [] as { data: { id: string }[] | null; error: { message: string } | null }[],
  notify: vi.fn(),
  kick: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    channel: () => ({
      on: (_event: string, filter: { table: string }, callback: typeof h.onAck) => {
        if (filter.table === "attention_acknowledgements") h.onAck = callback;
        return { subscribe: () => "ack-channel" };
      },
    }),
    removeChannel: h.off,
    from: () => ({
      update: (values: unknown) => {
        const call = { values, filters: [] as unknown[][] };
        h.updates.push(call);
        const chain = {
          eq: (...a: unknown[]) => (call.filters.push(["eq", ...a]), chain),
          is: (...a: unknown[]) => (call.filters.push(["is", ...a]), chain),
          in: (...a: unknown[]) => (call.filters.push(["in", ...a]), chain),
          select: () => Promise.resolve(h.results.shift() ?? { data: [{ id: "x" }], error: null }),
        };
        return chain;
      },
    }),
  },
}));
vi.mock("@/lib/pushApi", () => ({ notifyJobAssigned: h.notify }));
vi.mock("@/lib/customerNotifyApi", async (load) => ({ ...(await load<object>()), kickCustomerNotifications: h.kick }));
vi.mock("@/features/control/hooks/useIsDesktop", () => ({ useIsDesktop: () => h.desktop }));
vi.mock("@/features/control/desktop/useDayPlan", () => ({ useDayPlan: () => h.day }));
vi.mock("@/features/control/desktop/useDriverFits", () => ({
  useDriverFits: (plan: DayPlan | null, target: PlacedJob | null) => {
    const ranked = plan && target ? rankFits(plan.drivers.map((d) => assessDriver(d, plan, target, { miles: d.id === "sam" ? 5 : 50, minutes: 20 }))) : [];
    return { ranked, best: bestFit(ranked), loading: false, mapsOff: false, driversFailed: h.day.driversFailed };
  },
}));
vi.mock("@/features/attention/hooks/useAttentionData", () => ({ useAttentionData: () => h.attention }));
vi.mock("@/features/control/hooks/useAdminControlData", () => {
  const list = { data: [], isLoading: false, isError: false, refetch: vi.fn() };
  return {
    useAdminKpis: () => ({ ...list, data: { podReview: 0 } }), usePodReviewQueue: () => list, useRecentCompleted: () => list,
    useDispatchBoard: () => list, useUnassignedQueue: () => list,
  };
});
vi.mock("@/features/control/components/AssignDriverModal", () => ({ AssignDriverModal: ({ jobRef }: { jobRef: string }) => <div role="dialog">Choose for {jobRef}</div> }));

import { ControlOverview } from "@/features/control/pages/ControlOverview";
import { Toaster } from "@/components/ui/toaster";

const TODAY = "2026-11-20";
const NOW = new Date(`${TODAY}T10:00:00Z`);
const job = (over: Partial<PlanJob> & { id: string }): PlanJob => ({
  ref: over.id, reg: over.id.toUpperCase(), vehicle: "", status: "ready_for_pickup", driverId: null, driverName: null,
  pickupCity: "Derby", pickupPostcode: "DE1 1AA", deliveryCity: "Leeds", deliveryPostcode: "LS1 1AA", jobDate: TODAY,
  collectFrom: "14:00", collectTo: null, deliverBy: null, routeMinutes: 90, routeMiles: 75, collectedAt: null, deliveredAt: null, updatedAt: NOW.toISOString(), ...over,
});
const drivers: PlanDriver[] = [["sam", "Sam Reed"], ["jo", "Jo Park"]].map(([id, name]) => ({ id, name, phone: null, homePostcode: "NG1 1AA", maxDailyMiles: null, blockedReason: null }));
const setPlan = (jobs: PlanJob[]) => { h.day = { plan: buildDayPlan({ jobs, drivers, today: TODAY, now: NOW }), staleIds: new Set(), now: NOW, isLoading: false, isError: false, isFetching: false, refetch: vi.fn(), updatedAt: NOW.getTime(), driversLoading: false, driversError: false, driversChecked: true }; };

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><ControlOverview /><Toaster /></MemoryRouter></QueryClientProvider>);
}
const panel = () => within(screen.getByRole("complementary"));

beforeEach(() => {
  h.desktop = true;
  h.updates = [];
  h.results = [];
  h.notify.mockClear();
  h.kick.mockClear();
  h.attention = { data: { exceptions: [], acknowledgedExceptions: [], acknowledgedCount: 0 }, isLoading: false, isError: false, isFetching: false, refetch: vi.fn() };
  setPlan([job({ id: "ab1" })]);
});

describe("desktop Command Center", () => {
  it("shows the plan on a desktop and leaves the phone page as it was", () => {
    const first = open();
    expect(screen.getByText("One move today. It needs a driver.")).toBeInTheDocument();
    expect(screen.getByText("Today's plan")).toBeInTheDocument();
    expect(h.kick).toHaveBeenCalledTimes(1);
    first.unmount();
    h.desktop = false;
    open();
    expect(screen.queryByText("Today's plan")).not.toBeInTheDocument();
    expect(screen.getByText("Organisation dispatch & operational control")).toBeInTheDocument();
    expect(h.kick).toHaveBeenCalledTimes(2); // queued customer updates still go out from both
  });

  it("suggests a driver with the reason and changes nothing until asked", () => {
    open();
    expect(panel().getByText("Give AB1 to Sam Reed")).toBeInTheDocument();
    expect(panel().getByText(/home is 5 miles from the collection/)).toBeInTheDocument();
    expect(h.updates).toEqual([]);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("only takes a job that still has no driver, tells the driver, and can be undone", async () => {
    open();
    fireEvent.click(panel().getByRole("button", { name: "Assign Sam" }));
    await screen.findByText("AB1 given to Sam Reed");
    expect(h.updates[0]).toEqual({
      values: { driver_id: "sam", driver_name: "Sam Reed" },
      filters: [["eq", "id", "ab1"], ["is", "driver_id", null], ["in", "status", expect.arrayContaining(["ready_for_pickup", "assigned"])]],
    });
    expect(h.notify).toHaveBeenCalledExactlyOnceWith("ab1");

    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await screen.findByText("AB1 has no driver again");
    expect(h.updates[1]).toEqual({
      values: { driver_id: null, driver_name: null },
      filters: [["eq", "id", "ab1"], ["eq", "driver_id", "sam"], ["in", "status", expect.any(Array)]],
    });
  });

  it("does not overwrite a colleague who got there first", async () => {
    h.results = [{ data: [], error: null }];
    open();
    fireEvent.click(panel().getByRole("button", { name: "Assign Sam" }));
    await screen.findByText("AB1 was not assigned");
    expect(h.notify).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  });

  it("gives both legs of a run, and keeps the first if the second is refused", async () => {
    setPlan([job({ id: "ab1" }), job({ id: "cd2", pickupPostcode: "LS1 9ZZ", collectFrom: "17:00" })]);
    h.results = [{ data: [{ id: "ab1" }], error: null }, { data: null, error: { message: "Not allowed" } }];
    open();
    fireEvent.click(panel().getByRole("button", { name: "Assign both" }));
    await screen.findByText("CD2 was not assigned");
    expect(screen.getByText("AB1 given to Sam Reed")).toBeInTheDocument();
    expect(h.notify.mock.calls).toEqual([["ab1"]]);
  });

  it("opens the usual driver list for a different choice", async () => {
    open();
    fireEvent.click(panel().getByRole("button", { name: "Choose someone else" }));
    await waitFor(() => expect(screen.getByRole("dialog")).toHaveTextContent("Choose for AB1"));
  });

  it("shows the agreed time, or links to the form to add one", () => {
    const first = open();
    expect(panel().getByText("Collects today at 14:00")).toBeInTheDocument();
    expect(panel().queryByRole("link", { name: "Add a time" })).not.toBeInTheDocument();
    first.unmount();
    setPlan([job({ id: "ab1", collectFrom: null })]);
    open();
    expect(panel().getByText(/Collects today, no time set/)).toBeInTheDocument();
    expect(panel().getByRole("link", { name: "Add a time" })).toHaveAttribute("href", "/jobs/ab1/edit?from=/control");
  });

  it("never claims a missed job had no time, and says when a time can't be met", () => {
    setPlan([job({ id: "ab1", jobDate: "2026-11-19" })]);
    const first = open();
    expect(panel().getByText(/Was due yesterday at 14:00/)).toBeInTheDocument();
    first.unmount();
    setPlan([job({ id: "ab1", collectFrom: "10:10" })]); // 10 minutes away; the nearest driver needs 20
    open();
    expect(panel().getByText("Nobody who is free would get there for 10:10.")).toBeInTheDocument();
    expect(panel().getByRole("button", { name: "Choose a driver" })).toBeInTheDocument();
  });

  it("never says all clear when the alerts could not be loaded", () => {
    setPlan([job({ id: "ab1", driverId: "sam", driverName: "Sam Reed" })]);
    const ok = open();
    expect(panel().getByText("All clear")).toBeInTheDocument();
    ok.unmount();
    h.attention = { ...h.attention, data: undefined, isError: true };
    open();
    expect(panel().queryByText("All clear")).not.toBeInTheDocument();
    expect(panel().getByRole("alert")).toHaveTextContent("Some checks couldn't be loaded");
  });

  it("says driver records failed to load, not that nobody is free", () => {
    h.day = { ...h.day, plan: buildDayPlan({ jobs: [job({ id: "ab1" })], drivers: [], today: TODAY, now: NOW }), driversError: true, driversFailed: true };
    open();
    expect(panel().getByText("Driver records couldn't be loaded, so there is no suggestion.")).toBeInTheDocument();
    expect(screen.getByText(/driver list couldn't be loaded/)).toBeInTheDocument();
  });

  it("offers a retry when the plan could not be loaded, not an empty day", () => {
    h.day = { ...h.day, plan: null, isError: true };
    open();
    expect(screen.getByText("Unable to load today's plan")).toBeInTheDocument();
    expect(screen.queryByText("Nothing is on the road right now.")).not.toBeInTheDocument();
    expect(screen.queryByText("All clear")).not.toBeInTheDocument();
    expect(panel().getByText("Decisions will show here once today's plan loads.")).toBeInTheDocument();
  });
});

it("opens the gated phone plan from the shared overview and hands the correct reference to assignment", async () => {
  vi.stubEnv("VITE_MOBILE_PLANNING", "true");
  try {
    h.desktop = false;
    open();
    fireEvent.click(screen.getByRole("button", { name: /Planning board/ }));
    const board = within(screen.getByRole("dialog"));
    fireEvent.click(board.getByRole("button", { name: /Refresh plan/ }));
    expect(h.attention.refetch).toHaveBeenCalled();
    fireEvent.click(board.getByRole("button", { name: /Decisions/ }));
    fireEvent.click(board.getByText("AB1 has no driver"));
    fireEvent.click(board.getByRole("button", { name: "Review assignment" }));
    expect(await screen.findByText("Choose for ab1")).toBeInTheDocument();
  } finally { vi.unstubAllEnvs(); }
});

it("exposes alerts beyond the first ten and keeps the original queue available", () => {
  h.desktop = false;
  const exceptions = Array.from({ length: 11 }, (_, i) => ({
    id: String(i), severity: "medium", category: "state", title: "Alert " + i, detail: "Review job",
    createdAt: NOW.toISOString(), actionLabel: "Open", actionRoute: "/control/jobs",
  }));
  h.attention = { ...h.attention, data: { exceptions } };
  open();
  expect(screen.queryByText("Alert 10")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Show all 11 exceptions" }));
  expect(screen.getByText("Alert 10")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Show first 10" }));
  expect(screen.queryByText("Alert 10")).toBeNull();
});

it("reports unavailable phone alerts without claiming a clear queue", () => {
  h.desktop = false;
  h.attention = { ...h.attention, data: undefined, isError: true };
  open();
  expect(screen.getByText("Unable to load exceptions")).toBeInTheDocument();
  expect(screen.queryByText("All Clear")).toBeNull();
});

it.each([true, false])("refreshes the overview on another controller's acknowledgement (desktop=%s)", desktop => {
  h.desktop = desktop;
  h.onAck = undefined;
  h.off.mockClear();
  const client = new QueryClient();
  const key = ["attention-center", "org", {}];
  client.setQueryData(key, { exceptions: [] });
  const page = render(<QueryClientProvider client={client}><MemoryRouter><ControlOverview /></MemoryRouter></QueryClientProvider>);
  expect(client.getQueryState(key)?.isInvalidated).toBe(false);
  const emit = () => h.onAck?.({ eventType: "INSERT" });
  emit();
  expect(client.getQueryState(key)?.isInvalidated).toBe(true);
  page.unmount();
  expect(h.off).toHaveBeenCalledWith("ack-channel");
});

it("does not announce All Clear when part of the mobile alert feed failed", () => {
  h.desktop = false;
  h.attention = { ...h.attention, data: { exceptions: [], incomplete: true } };
  open();
  expect(screen.getByText(/Some alerts could not be checked/)).toBeInTheDocument();
  expect(screen.queryByText(/all clear/i)).toBeNull();
});
