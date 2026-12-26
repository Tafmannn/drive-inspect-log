/** What the desktop Jobs page says happens next on a job, and how it is grouped. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { AttentionException } from "@/features/attention/types/exceptionTypes";
import { buildDayPlan, type PlanJob } from "@/features/control/desktop/dayPlan";
import { canGive, collectionCell, describeJob, groupLines, overlapping, type LineContext } from "@/features/control/desktop/jobs/jobLines";
import type { JobControlRow } from "@/features/control/hooks/useControlJobsData";

const TODAY = "2026-11-20";
const NOW = new Date(`${TODAY}T10:00:00Z`);

// The app-wide stale rule reads the clock itself.
beforeAll(() => void vi.useFakeTimers({ toFake: ["Date"], now: NOW }));
afterAll(() => void vi.useRealTimers());

type Row = Partial<JobControlRow> & { id: string };
const row = (over: Row): JobControlRow => ({
  external_job_number: over.id, vehicle_reg: over.id.toUpperCase(), vehicle_make: null, vehicle_model: null, status: "ready_for_pickup",
  driver_id: null, driver_name: null, resolvedDriverName: over.driver_id ? "Sam Reed" : null, pickup_city: "Derby", pickup_postcode: "DE1 1AA",
  delivery_city: "Leeds", delivery_postcode: "LS1 1AA", job_date: TODAY, updated_at: NOW.toISOString(), priority: null, completed_at: null,
  client_company: null, client_name: null, has_pickup_inspection: false, has_delivery_inspection: false, ...over,
} as JobControlRow);

type Timing = Partial<Pick<PlanJob, "collectFrom" | "collectTo" | "deliverBy" | "routeMinutes" | "collectedAt">>;
const planJob = (r: JobControlRow, t: Timing = {}): PlanJob => ({
  id: r.id, ref: r.id, reg: r.vehicle_reg, vehicle: "", status: r.status, driverId: r.driver_id, driverName: r.resolvedDriverName,
  pickupCity: r.pickup_city, pickupPostcode: r.pickup_postcode, deliveryCity: r.delivery_city, deliveryPostcode: r.delivery_postcode, jobDate: r.job_date,
  collectFrom: null, collectTo: null, deliverBy: null, routeMinutes: 60, routeMiles: 50, collectedAt: null, deliveredAt: null, updatedAt: r.updated_at, ...t,
});
const alert = (over: Partial<AttentionException>): AttentionException => ({
  id: "a", severity: "high", category: "billing", title: "", detail: "", createdAt: "", actionLabel: "", actionRoute: "", ...over,
});

function lines(rows: [JobControlRow, Timing?][], extra: { alerts?: Record<string, AttentionException[]>; evidence?: string[]; noPlan?: boolean } = {}) {
  const plan = extra.noPlan ? null : buildDayPlan({ jobs: rows.map(([r, t]) => planJob(r, t)), drivers: [], today: TODAY, now: NOW });
  const ctx: LineContext = { plan, alertsByJob: new Map(Object.entries(extra.alerts ?? {})), evidenceIds: new Set(extra.evidence), today: TODAY, nowMs: NOW.getTime() };
  const placed = new Map(plan ? [...plan.jobs, ...plan.upcoming].map((j) => [j.id, j]) : []);
  return rows.map(([r]) => describeJob(r, placed.get(r.id) ?? null, ctx));
}
const step = (r: Row, t?: Timing, extra?: Parameters<typeof lines>[1]) => {
  const { kind, group, tone, title, sub } = lines([[row(r), t]], extra)[0].step;
  return { kind, group, tone, title, sub };
};
const road: Row = { id: "a", status: "in_transit", driver_id: "sam" };

describe("what is next on a job", () => {
  it("asks for a driver and says when it collects, without inventing a time", () => {
    expect(step({ id: "a" }, { collectFrom: "14:00" })).toMatchObject({ kind: "assign", group: "needs", title: "Assign a driver", sub: "Collects today at 14:00" });
    expect(step({ id: "a" }).sub).toBe("Collects today");
    expect(step({ id: "a", job_date: "2026-11-19" })).toMatchObject({ tone: "danger", sub: "Was due yesterday" });
    expect(step({ id: "a", job_date: null }).sub).toBe("No collection date");
  });

  it("only calls a move late against an agreed delivery time", () => {
    const collected = { collectedAt: `${TODAY}T08:00:00Z` };
    expect(step(road, { ...collected, deliverBy: "09:30" })).toMatchObject({ kind: "late", group: "needs", title: "Running late", sub: "30m late" });
    expect(step(road, { ...collected })).toMatchObject({ kind: "road", group: "moving", title: "On the road", sub: "1h over route time" });
    expect(step(road, { ...collected, routeMinutes: 180 })).toMatchObject({ title: "Arriving 11:00", sub: "Within route time" });
    expect(step(road)).toMatchObject({ title: "On the road", sub: "Collection time not recorded" });
  });

  it("flags the next collection a late driver will miss", () => {
    const [first, second] = lines([[row(road), { collectedAt: `${TODAY}T09:30:00Z` }], [row({ id: "b", driver_id: "sam" }), { collectFrom: "10:15" }]]);
    expect(first.step).toMatchObject({ group: "needs", title: "Next collection at risk", sub: "B at 10:15" });
    expect(second.step).toMatchObject({ group: "ahead", tone: "danger", sub: "Driver still on another job" });
  });

  it("separates a missed collection from one that has only just passed", () => {
    expect(step({ id: "a", driver_id: "sam" }, { collectFrom: "09:00" })).toMatchObject({ kind: "overdue", group: "needs", title: "Not collected yet", sub: "Was due at 09:00" });
    expect(step({ id: "a", driver_id: "sam" }, { collectFrom: "09:50" })).toMatchObject({ group: "ahead", tone: "warning", sub: "Not started yet" });
    expect(step({ id: "a", driver_id: "sam" })).toMatchObject({ group: "ahead", tone: "muted", title: "Collects today", sub: "Driver assigned, no time set" });
  });

  it("says less, never 'on time', when the plan did not load", () => {
    expect(step(road, {}, { noPlan: true })).toMatchObject({ group: "moving", title: "On the road", sub: "" });
    expect(step({ id: "a" }, {}, { noPlan: true })).toMatchObject({ kind: "assign", sub: "Collects today" });
    expect(step({ id: "a", driver_id: "sam" }, {}, { noPlan: true })).toMatchObject({ title: "Collects today", sub: "Driver assigned" });
  });

  it("asks for an update when nothing has happened for a day", () => {
    expect(step({ ...road, updated_at: "2026-11-17T09:00:00Z" })).toMatchObject({ kind: "stale", group: "needs", sub: "Nothing for 3 days" });
  });

  it("puts a serious alert first, but not a price or a minor one while the job is running", () => {
    const mot = alert({ category: "compliance", severity: "critical", title: "Vehicle collected without MOT clearance" });
    expect(step(road, {}, { alerts: { a: [mot] } })).toMatchObject({ kind: "alert", group: "needs", tone: "danger", sub: mot.title });
    expect(step(road, {}, { alerts: { a: [alert({ title: "Completed job has no price" }), alert({ category: "compliance", severity: "low", title: "x" })] } }).kind).toBe("road");
  });

  it("names what is missing from a delivered job", () => {
    const done: Row = { id: "a", status: "pod_ready", driver_id: "sam", has_pickup_inspection: true };
    expect(step(done)).toMatchObject({ kind: "review", group: "needs", title: "No delivery inspection" });
    expect(step({ ...done, has_delivery_inspection: true }).title).toBe("Review the POD");
    const unsigned = alert({ category: "evidence", title: "Missing customer signature" });
    expect(step({ ...done, has_delivery_inspection: true }, {}, { alerts: { a: [unsigned] } })).toMatchObject({ title: "Get a signature", sub: "The customer hasn't signed" });
  });

  it("keeps finished jobs on the office's list until they are priced and invoiced", () => {
    const done: Row = { id: "a", status: "completed", driver_id: "sam", completed_at: `${TODAY}T09:00:00Z`, has_pickup_inspection: true, has_delivery_inspection: true };
    expect(step(done)).toMatchObject({ kind: "finished", group: "finished", title: "Finished", sub: "Today" });
    expect(step(done, {}, { alerts: { a: [alert({ title: "Completed job has no price" })] } })).toMatchObject({ kind: "billing", title: "Set a price" });
    expect(step({ ...done, has_delivery_inspection: false }, {}, { evidence: ["a"] })).toMatchObject({ kind: "evidence", group: "needs", title: "No delivery inspection" });
    // Marked as resolved by an admin: it is no longer in the queue, so it stops asking.
    expect(step({ ...done, has_delivery_inspection: false }).kind).toBe("finished");
    expect(step({ id: "a", status: "cancelled" })).toMatchObject({ kind: "closed", group: "other", title: "Cancelled" });
  });
});

describe("the list", () => {
  it("groups by who acts next, most urgent first", () => {
    const all = lines([
      [row({ id: "later", driver_id: "sam", job_date: "2026-11-22" })],
      [row({ id: "soon", driver_id: "sam", job_date: "2026-11-21" })],
      [row({ id: "tomorrow", job_date: "2026-11-21" })],
      [row({ id: "missed", job_date: "2026-11-19" })],
      [row({ id: "moving", status: "pickup_in_progress", driver_id: "jo" })],
      [row({ id: "done", status: "completed", completed_at: `${TODAY}T09:00:00Z` })],
    ]);
    expect(groupLines(all).map((g) => [g.title, g.lines.map((l) => l.id)])).toEqual([
      ["Needs you", ["missed", "tomorrow"]], ["Moving now", ["moving"]], ["Coming up", ["soon", "later"]], ["Recently finished", ["done"]],
    ]);
  });

  it("offers ticking only for jobs nobody has, and spots two that overlap", () => {
    const [a, b, c] = lines([[row({ id: "a" }), { collectFrom: "13:00" }], [row({ id: "b" }), { collectFrom: "13:30" }], [row({ id: "c", driver_id: "sam" })]]);
    expect([a, b, c].map(canGive)).toEqual([true, true, false]);
    expect(overlapping([a.placed!, b.placed!])?.map((j) => j.id)).toEqual(["a", "b"]);
    const [d, e] = lines([[row({ id: "d" }), { collectFrom: "13:00" }], [row({ id: "e" }), { collectFrom: "14:00" }]]);
    expect(overlapping([d.placed!, e.placed!])).toBeNull();
  });

  it("shows when a job was really collected, and says when no time was set", () => {
    const [moving, planned, unknown] = lines([
      [row(road), { collectFrom: "08:00", collectedAt: "2026-11-19T18:40:00Z" }], [row({ id: "b" })], [row({ id: "c", job_date: null })],
    ]);
    expect(collectionCell(moving, TODAY)).toEqual({ day: "Yesterday", time: "18:40" });
    expect(collectionCell(planned, TODAY)).toEqual({ day: "Today", time: "No time set" });
    expect(collectionCell(unknown, TODAY)).toEqual({ day: "No date", time: "" });
  });
});
