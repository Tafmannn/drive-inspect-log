import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dayLabel, isWaitingForCollectionDay, ukToday } from "@/lib/collectionDate";
import { groupJobsByQueue, isJobStale, staleCollectionFilter } from "@/features/jobs/selectors";
import { rankJobs } from "@/lib/executionRanking";
import { deriveJobSummaries } from "@/lib/driverJobSummary";
import { validateBooking, bookingSectionForField } from "@/features/jobs/bookingValidation";
import type { Job } from "@/lib/types";

const YESTERDAY = "2026-07-14", TODAY = "2026-07-15", TOMORROW = "2026-07-16", NEXT_WEEK = "2026-07-22";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-07-15T09:00:00Z")); });
afterEach(() => { vi.useRealTimers(); });

const job = (id: string, over: Partial<Job> = {}) => ({
  id, external_job_number: id, status: "ready_for_pickup", driver_id: "d1", vehicle_reg: id,
  pickup_postcode: "G1 1AA", delivery_postcode: "LS1 1AA", has_pickup_inspection: false, has_delivery_inspection: false,
  job_date: null, earliest_delivery_date: null, pickup_time_from: null, route_order: null,
  created_at: "2026-07-01T10:00:00Z", updated_at: "2026-07-10T10:00:00Z", ...over,
}) as Job;
const order = (...jobs: Job[]) => rankJobs(jobs).map((j) => j.id);

describe("UK calendar day", () => {
  it("uses the UK day, not the UTC day, just after midnight in summer", () => {
    expect(ukToday(new Date("2026-07-14T23:30:00Z"))).toBe(TODAY);
  });
  it("labels days", () => {
    expect([dayLabel(YESTERDAY), dayLabel(TODAY), dayLabel(TOMORROW), dayLabel(NEXT_WEEK), dayLabel(null), dayLabel("nope")])
      .toEqual(["Yesterday", "Today", "Tomorrow", "Wed 22 Jul", null, null]);
  });
});

describe("stale jobs", () => {
  it("does not flag a job that is waiting for its collection day", () => {
    expect(isJobStale(job("a", { job_date: NEXT_WEEK }))).toBe(false);
    expect(isJobStale(job("a", { job_date: TODAY }))).toBe(false);
    expect(isJobStale(job("a", { status: "assigned", job_date: TOMORROW }))).toBe(false);
  });
  it("still flags missed collections, undated jobs, and jobs already under way", () => {
    expect(isJobStale(job("a", { job_date: YESTERDAY }))).toBe(true);
    expect(isJobStale(job("a"))).toBe(true);
    expect(isJobStale(job("a", { status: "in_transit", job_date: NEXT_WEEK }))).toBe(true);
    expect(isWaitingForCollectionDay({ status: "ready_for_pickup" })).toBe(false);
  });
  it("still asks for a driver on an unassigned future job", () => {
    const q = groupJobsByQueue([job("a", { driver_id: null, job_date: NEXT_WEEK }), job("b", { job_date: NEXT_WEEK })]);
    expect(q.needsAttention.map((j) => j.id)).toEqual(["a"]);
  });
  it("has a matching server filter", () => {
    expect(staleCollectionFilter(TODAY)).toBe("job_date.is.null,job_date.lt.2026-07-15,status.not.in.(assigned,ready_for_pickup)");
  });
});

describe("driver job order", () => {
  it("goes overdue, today, tomorrow, next week, undated", () => {
    expect(order(job("undated"), job("week", { job_date: NEXT_WEEK }), job("tomorrow", { job_date: TOMORROW }), job("today", { job_date: TODAY }), job("late", { job_date: YESTERDAY })))
      .toEqual(["late", "today", "tomorrow", "week", "undated"]);
  });
  it("puts the day before run order, and run order before pickup time within a day", () => {
    expect(order(job("week", { job_date: NEXT_WEEK, route_order: 1 }), job("tomorrow", { job_date: TOMORROW }))).toEqual(["tomorrow", "week"]);
    expect(order(job("x", { job_date: TODAY, route_order: 2, pickup_time_from: "08:00" }), job("y", { job_date: TODAY, route_order: 1 }))).toEqual(["y", "x"]);
  });
  it("does not treat a future collection as due because its delivery date has passed", () => {
    expect(rankJobs([job("a", { job_date: TOMORROW, earliest_delivery_date: TODAY })])[0].execution_class).toBe("eligible_due_later");
  });
  it("keeps date order for the jobs locked behind one in progress", () => {
    expect(order(job("tomorrow", { job_date: TOMORROW, pickup_time_from: "07:00" }), job("today", { job_date: TODAY }), job("live", { status: "pickup_in_progress", job_date: TOMORROW })))
      .toEqual(["live", "today", "tomorrow"]);
  });
  it("puts a collected vehicle first unless it cannot be delivered yet", () => {
    const today = job("today", { job_date: TODAY });
    expect(order(today, job("moving", { status: "in_transit", job_date: YESTERDAY }))).toEqual(["moving", "today"]);
    expect(order(job("held", { status: "in_transit", job_date: YESTERDAY, earliest_delivery_date: NEXT_WEEK }), today)).toEqual(["today", "held"]);
  });
  it("marks exactly one dated job as recommended, so out-of-order starts are still queried", () => {
    const s = deriveJobSummaries(rankJobs([job("b", { job_date: TODAY }), job("a", { job_date: YESTERDAY })]));
    expect(s.map((x) => [x.job_id, x.is_recommended, x.recommendation_reason])).toEqual([
      ["a", true, "Collection was due Yesterday"], ["b", false, "Scheduled for today"],
    ]);
  });
});

describe("collection time on the driver's list", () => {
  beforeEach(() => { vi.setSystemTime(new Date(`${TODAY}T13:45:00`)); });
  const reason = (over: Parameters<typeof job>[1]) => {
    const ranked = rankJobs([job("a", over)], TODAY);
    return [ranked[0].execution_reason, deriveJobSummaries(ranked)[0].recommendation_reason];
  };
  it("shows an agreed time as 'at' and a window as 'from'", () => {
    expect(reason({ job_date: TODAY, pickup_time_from: "14:00" })[0]).toBe("Pickup at 14:00");
    expect(reason({ job_date: TODAY, pickup_time_from: "14:00", pickup_time_to: "16:00" })[0]).toBe("Pickup from 14:00");
  });
  it("never lets a time hide an overdue day, or follow the vehicle after it is collected", () => {
    expect(reason({ job_date: YESTERDAY, pickup_time_from: "09:00" })).toEqual(["Collection was due Yesterday", "Collection was due Yesterday"]);
    for (const text of reason({ job_date: TODAY, pickup_time_from: "09:00", status: "in_transit", has_pickup_inspection: true })) expect(text).not.toMatch(/Pickup/);
  });
});

describe("booking", () => {
  const opts = { clientSelected: true, oneOff: false };
  it("requires a collection date on new bookings only", () => {
    expect(validateBooking({}, { isEdit: false, ...opts }).job_date).toBe("Collection date is required");
    expect(validateBooking({ job_date: TODAY }, { isEdit: false, ...opts }).job_date).toBeUndefined();
    expect(validateBooking({}, { isEdit: true, ...opts }).job_date).toBeUndefined();
    expect(bookingSectionForField("job_date")).toBe("pickup");
  });
});
