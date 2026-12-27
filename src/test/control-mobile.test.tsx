import { expect, it, vi } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ACTIVE_STATUSES } from "@/lib/statusConfig";
import { readPages, ukWindow, READY, MOVING } from "@/features/control/dispatchQueues";
import { jobsViewDef, jobsViewUrl, resolveJobsView } from "@/features/control/pages/jobs/jobsView";
import { buildDayPlan, type PlanJob } from "@/features/control/desktop/dayPlan";
import { MobilePlan } from "@/features/control/components/MobilePlan";

const day = vi.hoisted(() => vi.fn());
vi.mock("@/features/control/desktop/useDayPlan", () => ({ useDayPlan: day }));

it("reads 601 records across page boundaries including the final one", async () => {
  const data = Array.from({ length: 601 }, (_, i) => ({ id: String(i) }));
  const load = vi.fn(async (i: number, j: number) => ({ data: data.slice(i, j + 1), count: data.length, error: null }));
  expect(await readPages(load)).toEqual(data);
  expect(load).toHaveBeenCalledTimes(4);
});
it("handles an empty roster", async () => {
  expect(await readPages(async () => ({ data: [], count: 0, error: null }))).toEqual([]);
});
it("rejects a partial result after a page failure", async () => {
  await expect(readPages(async first => ({ data: [{ id: "x" }], count: 2, error: first ? new Error("offline") : null }))).rejects.toThrow("offline");
});
it("rejects overlapping pages", async () => {
  await expect(readPages(async () => ({ data: [{ id: "x" }], count: 2, error: null }))).rejects.toThrow(/order changed/);
});
it("detects counts changing between pages", async () => {
  await expect(readPages(async i => ({ data: [{ id: String(i) }], count: 2 + i, error: null }))).rejects.toThrow(/Incomplete/);
});
it("uses UK calendar days even across both daylight saving boundaries", () => {
  expect(ukWindow(new Date("2026-03-29T11:00Z"))).toEqual(["2026-03-29T00:00:00.000Z", "2026-03-29T23:00:00.000Z"]);
  expect(ukWindow(new Date("2026-10-24T23:30Z"))).toEqual(["2026-10-24T23:00:00.000Z", "2026-10-26T00:00:00.000Z"]);
});
it("partitions every active status once and keeps distinct job view links", () => {
  expect([...READY, ...MOVING].sort()).toEqual([...ACTIVE_STATUSES].sort());
  expect(MOVING).toContain("pickup_complete");
  for (const view of ["ready", "moving", "today"] as const) {
    const url = new URL(jobsViewUrl(view, "York"), "https://example.test");
    expect(jobsViewDef(resolveJobsView(url.searchParams)).listStatus).toBe(view);
    expect(url.searchParams.get("search")).toBe("York");
  }
});

const now = new Date("2026-11-20T09:00:00Z");
const job: PlanJob = {
  ref: "AX002", id: "j2", reg: "AB26 ABC", vehicle: "", status: "ready_for_pickup", driverId: null, driverName: null,
  pickupCity: "Leeds", pickupPostcode: "LS1", deliveryCity: "York", deliveryPostcode: "YO1", jobDate: "2026-11-20",
  collectFrom: null, collectTo: null, deliverBy: null, routeMinutes: null, routeMiles: null, collectedAt: null, deliveredAt: null, updatedAt: now.toISOString(),
};
function show(stale = false) {
  const assign = vi.fn();
  day.mockReturnValue({ now, updatedAt: now.getTime(), staleIds: new Set(), driversChecked: true, isError: stale,
    plan: buildDayPlan({ jobs: [job], drivers: [], today: "2026-11-20", now }) });
  render(<MemoryRouter><MobilePlan exceptions={[]} pods={[]} podTotal={0} incomplete={false} refresh={vi.fn()} assign={assign} /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: /Planning board/ }));
  fireEvent.click(screen.getByRole("button", { name: /Decisions/ }));
  fireEvent.click(within(screen.getByRole("dialog")).getByText("AB26 ABC has no driver"));
  return assign;
}
it("preserves untimed jobs, searches spaced registrations, and passes the right assignment target", () => {
  const assign = show();
  expect(screen.getByText("Time unset")).toBeInTheDocument();
  const search = screen.getByLabelText("Search plan");
  fireEvent.change(search, { target: { value: "Hull" } });
  expect(screen.getByText(/No moves match/)).toBeInTheDocument();
  fireEvent.change(search, { target: { value: "ab26abc" } });
  expect(screen.getByText("Time unset")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Review assignment" }));
  expect(assign).toHaveBeenCalledWith(expect.objectContaining({ id: "j2", ref: "AX002" }));
});
it("does not offer assignment when the last refresh failed", () => {
  show(true);
  expect(screen.queryByText("Review assignment")).toBeNull();
  expect(screen.getAllByText(/out of date/).length).toBeGreaterThan(0);
});

it("shows an explicit retry when the plan cannot load", () => {
  const refetch = vi.fn();
  day.mockReturnValue({ plan: null, isError: true, refetch });
  render(<MemoryRouter><MobilePlan exceptions={[]} pods={[]} podTotal={0} incomplete={false} refresh={vi.fn()} assign={vi.fn()} /></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(refetch).toHaveBeenCalledOnce();
  expect(screen.queryByText(/0 moves/)).toBeNull();
});
