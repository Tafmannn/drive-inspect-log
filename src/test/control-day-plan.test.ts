import { describe, it, expect } from "vitest";
import { clock, countWord, dayMinutes, duration, parseClock } from "@/features/control/desktop/planTime";
import { againstPlan, buildDayPlan, nextAtRisk, UNASSIGNED_LANE, type PlanDriver, type PlanJob } from "@/features/control/desktop/dayPlan";
import { assessDriver, bestFit, buttonName, driverOrigin, findRunPair, fitReason, rankFits } from "@/features/control/desktop/driverFit";
import { alertKind, briefing, buildDecisions, type PodRow } from "@/features/control/desktop/decisions";
import { askPlan } from "@/features/control/desktop/askPlan";
import type { AttentionException } from "@/features/attention/types/exceptionTypes";

const TODAY = "2026-11-20"; // winter: UK time is UTC
const at = (hhmm: string, day = TODAY) => `${day}T${hhmm}:00Z`;

function job(over: Partial<PlanJob> & { id: string }): PlanJob {
  return {
    ref: over.id, reg: over.id.toUpperCase(), vehicle: "", status: "ready_for_pickup", driverId: null, driverName: null,
    pickupCity: "Derby", pickupPostcode: "DE1 1AA", deliveryCity: "Leeds", deliveryPostcode: "LS1 1AA",
    jobDate: TODAY, collectFrom: null, collectTo: null, deliverBy: null, routeMinutes: 90, routeMiles: 75,
    collectedAt: null, deliveredAt: null, updatedAt: at("08:00"), ...over,
  };
}
const driver = (id: string, over: Partial<PlanDriver> = {}): PlanDriver => ({
  id, name: `${id} Test`, phone: null, homePostcode: "NG1 1AA", maxDailyMiles: null, blockedReason: null, ...over,
});
const plan = (jobs: PlanJob[], drivers: PlanDriver[] = [driver("Sam"), driver("Jo")], now = "12:00") =>
  buildDayPlan({ jobs, drivers, today: TODAY, now: new Date(at(now)) });
const alert = (over: Partial<AttentionException>): AttentionException => ({
  id: "x", severity: "medium", category: "compliance", title: "t", detail: "d", createdAt: at("08:00"), actionLabel: "Open", actionRoute: "/control/drivers", ...over,
});

describe("plan time", () => {
  it("reads the clock in UK time, summer and winter, across midnight", () => {
    expect(dayMinutes("2026-11-20T09:30:00Z", TODAY)).toBe(570);
    expect(dayMinutes("2026-07-01T23:30:00Z", "2026-07-02")).toBe(30); // 00:30 BST
    expect(dayMinutes("2026-11-19T22:00:00Z", TODAY)).toBe(-120);
    expect(dayMinutes("nonsense", TODAY)).toBeNull();
    expect(dayMinutes(null, TODAY)).toBeNull();
  });

  it("reads the time formats people type, and nothing else", () => {
    expect([parseClock("14:30"), parseClock("14:30:00"), parseClock("2pm"), parseClock("2.30 pm"), parseClock("12am")]).toEqual([870, 870, 840, 870, 0]);
    expect([parseClock("14"), parseClock("25:00"), parseClock("13pm"), parseClock("morning"), parseClock("")]).toEqual([null, null, null, null, null]);
  });

  it("writes times the way people say them", () => {
    expect([clock(735), clock(1515), clock(-60)]).toEqual(["12:15", "01:15 tomorrow", "23:00 yesterday"]);
    expect([duration(45), duration(80), duration(120)]).toEqual(["45m", "1h 20m", "2h"]);
    expect([countWord(2, true), countWord(12)]).toEqual(["Two", "12"]);
  });
});

describe("buildDayPlan", () => {
  it("counts only today's moves and keeps later ones as upcoming", () => {
    const p = plan([
      job({ id: "a" }),
      job({ id: "b", jobDate: "2026-11-21" }),
      job({ id: "c", jobDate: "2026-11-18", driverId: "Sam", driverName: "Sam Test" }), // overdue: still to do
      job({ id: "d", jobDate: null }), // undated work is not lost
      job({ id: "e", status: "completed", driverId: "Jo", deliveredAt: at("10:00"), collectedAt: at("08:00") }),
      job({ id: "f", status: "completed", driverId: "Jo", deliveredAt: at("10:00", "2026-11-19") }),
      job({ id: "g", status: "cancelled" }),
    ]);
    expect(p.jobs.map((j) => j.id).sort()).toEqual(["a", "c", "d", "e"]);
    expect(p.upcoming.map((j) => j.id)).toEqual(["b"]);
    expect(p.counts).toEqual({ moves: 4, road: 0, toCollect: 3, delivered: 1, unassigned: 2 });
  });

  it("never invents a time: a job with no collection time has no place on the clock", () => {
    const p = plan([job({ id: "a" }), job({ id: "b", collectFrom: "14:00" }), job({ id: "c", collectFrom: "14:00", jobDate: "2026-11-18" })]);
    const lane = p.lanes.find((l) => l.id === UNASSIGNED_LANE)!;
    expect(lane.untimed.map((j) => j.id)).toEqual(["a", "c"]); // c's 14:00 was two days ago
    expect(lane.timed.map((j) => [j.id, j.startMin, j.endMin])).toEqual([["b", 840, 930]]);
  });

  it("expects arrival from the recorded collection plus the route time, and shows running over", () => {
    const road = { status: "in_transit", driverId: "Sam", driverName: "Sam Test", collectedAt: at("09:00") };
    const [a, b, c] = plan([job({ id: "a", ...road, routeMinutes: 240 }), job({ id: "b", ...road, routeMinutes: 90 }), job({ id: "c", ...road, routeMinutes: null })]).jobs;
    expect([a.expectedMin, a.overMin, a.progress]).toEqual([780, 0, 0.75]);
    expect([b.expectedMin, b.overMin, b.endMin]).toEqual([630, 90, 720]);
    expect([c.expectedMin, c.progress]).toEqual([null, null]);
  });

  it("stacks overlapping bars, and keeps a line for someone outside the driver list", () => {
    const p = plan([
      job({ id: "a", driverId: "Sam", collectFrom: "13:00" }),
      job({ id: "b", driverId: "Sam", collectFrom: "14:00" }),
      job({ id: "c", driverId: "gone", driverName: "Old Driver" }),
    ]);
    const sam = p.lanes.find((l) => l.id === "Sam")!;
    expect([sam.rows, sam.timed.map((j) => j.row)]).toEqual([2, [0, 1]]);
    expect(p.lanes.find((l) => l.id === "gone")?.name).toBe("Old Driver");
    expect(p.lanes[p.lanes.length - 1].name).toBe("Jo Test"); // free drivers come after busy ones
  });

  it("widens the clock for early or late work and for the current time", () => {
    expect(plan([]).axis).toMatchObject({ startMin: 420, endMin: 1080 });
    expect(plan([], [], "20:30").axis.endMin).toBe(1260);
    expect(plan([job({ id: "a", collectFrom: "05:30" })]).axis.startMin).toBe(300);
    expect(plan([job({ id: "a", status: "in_transit", driverId: "Sam", collectedAt: at("20:00", "2026-11-19") })]).axis.startMin).toBe(420);
  });
});

describe("againstPlan", () => {
  const road = { status: "in_transit", driverId: "Sam", driverName: "Sam Test", collectedAt: at("09:00"), routeMinutes: 120 };
  it("says late only when a delivery time was agreed", () => {
    const check = (over: Partial<PlanJob>, now = "12:00") => againstPlan(plan([job({ id: "a", ...road, ...over })], undefined, now).jobs[0]);
    expect(check({ deliverBy: "11:30" })).toEqual({ tone: "danger", text: "30m late" });
    expect(check({ deliverBy: "13:00" }, "10:00")).toEqual({ tone: "success", text: "2h to spare" });
    expect(check({})).toEqual({ tone: "neutral", text: "1h over route time" });
    expect(check({}, "13:30")).toEqual({ tone: "warning", text: "2h 30m over route time" });
    expect(check({ routeMinutes: null })).toEqual({ tone: "neutral", text: "Route time not known" });
  });

  it("spots the next collection a running move puts at risk", () => {
    const p = plan([job({ id: "a", ...road }), job({ id: "b", driverId: "Sam", collectFrom: "11:45" }), job({ id: "c", driverId: "Sam", collectFrom: "17:00" })]);
    expect(nextAtRisk(p.jobs[0], p)?.id).toBe("b");
  });
});

describe("driver suggestions", () => {
  const target = job({ id: "t", collectFrom: "15:00" });
  const pick = (p: ReturnType<typeof plan>) => p.jobs.find((j) => j.id === "t")!;

  it("starts from the last delivery when there is one, otherwise home", () => {
    const p = plan([
      target,
      job({ id: "a", status: "in_transit", driverId: "Sam", collectedAt: at("11:30"), routeMinutes: 90, deliveryPostcode: "S1 1AA", deliveryCity: "Sheffield" }),
      job({ id: "b", status: "pod_ready", driverId: "Jo", collectedAt: at("08:00"), deliveredAt: at("10:00"), deliveryPostcode: "NG9 9AA" }),
    ], [driver("Sam"), driver("Jo"), driver("Lee")]);
    expect(driverOrigin(p.drivers[0], p, pick(p))).toMatchObject({ postcode: "S1 1AA", kind: "after", freeMin: 780 });
    expect(driverOrigin(p.drivers[1], p, pick(p))).toMatchObject({ postcode: "NG9 9AA", kind: "last-drop" });
    expect(driverOrigin(p.drivers[2], p, pick(p))).toMatchObject({ postcode: "NG1 1AA", kind: "home" });
  });

  it("ranks who can make it, and never suggests blocked, busy, late or unknown", () => {
    const people = [driver("Near"), driver("Far"), driver("Late"), driver("Busy"), driver("Blocked", { blockedReason: "Licence expired" }), driver("Unknown")];
    const p = plan([target, job({ id: "k", driverId: "Busy", collectFrom: "15:30" })], people);
    const legs: Record<string, { miles: number; minutes: number }> = { Near: { miles: 12, minutes: 30 }, Far: { miles: 60, minutes: 90 }, Late: { miles: 5, minutes: 400 }, Busy: { miles: 1, minutes: 5 }, Blocked: { miles: 1, minutes: 5 } };
    const ranked = rankFits(people.map((d) => assessDriver(d, p, pick(p), legs[d.id])));
    expect(ranked.map((f) => [f.driver.id, f.short])).toEqual([
      ["Near", "12 miles away"], ["Far", "60 miles away"], ["Unknown", "Distance not known"],
      ["Late", "3h 40m too late"], ["Busy", "On K then"], ["Blocked", "Licence expired"],
    ]);
    expect(bestFit(ranked)?.driver.id).toBe("Near");
    expect(fitReason(ranked[0], pick(p))).toBe("Near Test has nothing before this, and home is 12 miles from the collection. That leaves 2h 30m to spare.");
    expect(bestFit(rankFits([assessDriver(people[5], p, pick(p), undefined)]))).toBeNull();
    expect(fitReason(assessDriver(people[0], p, pick(p), { miles: 80, minutes: 175 }), pick(p))).toContain("That leaves only 5m to spare, so any delay would make it late.");
  });

  it("looks for the nearest driver once the agreed time has gone, and says so", () => {
    const p = plan([job({ id: "t", collectFrom: "11:00" })]); // it is 12:00
    const fit = assessDriver(p.drivers[0], p, pick(p), { miles: 5, minutes: 10 });
    expect([fit.verdict, fit.spareMin]).toEqual(["unchecked", null]);
    expect(fitReason(fit, pick(p))).toContain("The agreed collection time has passed, so check the timing.");
    const old = plan([job({ id: "t", collectFrom: "15:00", jobDate: "2026-11-18" })]);
    expect(fitReason(assessDriver(old.drivers[0], old, pick(old), { miles: 5, minutes: 10 }), pick(old))).toContain("The agreed collection time has passed");
  });

  it("does not trust a free time that is already slipping", () => {
    const p = plan([
      target, job({ id: "late", status: "in_transit", driverId: "Sam", collectedAt: at("08:00"), routeMinutes: 60 }),
      job({ id: "next", driverId: "Sam", collectFrom: "11:30", routeMinutes: 60, deliveryPostcode: "S1 1AA" }),
    ]);
    const fit = assessDriver(p.drivers[0], p, pick(p), { miles: 2, minutes: 5 });
    expect([fit.verdict, fit.short, bestFit([fit])]).toEqual(["unsure", "Not clear when free", null]);
  });

  it("says the timing is unchecked when the job has no collection time", () => {
    const p = plan([job({ id: "t" })]);
    const fit = assessDriver(p.drivers[0], p, pick(p), { miles: 1.2, minutes: 5 });
    expect([fit.verdict, fit.spareMin]).toEqual(["unchecked", null]);
    expect(fitReason(fit, pick(p))).toContain("There is no collection time on this job");
    expect(fitReason(fit, pick(p))).toContain("1 mile from the collection");
  });

  it("puts a driver over their own daily limit behind the others", () => {
    const people = [driver("A", { maxDailyMiles: 10 }), driver("B")];
    const p = plan([target], people);
    const ranked = rankFits([assessDriver(people[0], p, pick(p), { miles: 20, minutes: 30 }), assessDriver(people[1], p, pick(p), { miles: 40, minutes: 50 })]);
    expect(ranked.map((f) => f.driver.id)).toEqual(["B", "A"]);
  });

  it("pairs two unassigned moves that meet in one postcode district", () => {
    const p = plan([job({ id: "t", deliveryPostcode: "LS11 5AA" }), job({ id: "u", pickupPostcode: "ls11 9zz" }), job({ id: "v", pickupPostcode: "LS1 9ZZ" })]);
    expect(findRunPair(pick(p), p)).toMatchObject({ first: { id: "t" }, second: { id: "u" }, district: "LS11" });
    const clashing = plan([job({ id: "t", deliveryPostcode: "LS11 5AA", collectFrom: "15:00" }), job({ id: "u", pickupPostcode: "LS11 9ZZ", collectFrom: "15:30" })]);
    expect(findRunPair(pick(clashing), clashing)).toBeNull();
  });

  it("uses full names on buttons when two drivers share a first name", () => {
    const people = [driver("1", { name: "Sam Reed" }), driver("2", { name: "Sam Hill" }), driver("3", { name: "Jo Park" })];
    expect(people.map((d) => buttonName(d, people))).toEqual(["Sam Reed", "Sam Hill", "Jo"]);
  });
});

describe("decisions", () => {
  const pod: PodRow = { id: "p1", external_job_number: null, vehicle_reg: "P1", updated_at: at("09:00", "2026-11-18"), resolvedDriverName: "Jo Test" };
  const build = (p: ReturnType<typeof plan>, exceptions: AttentionException[] = [], pods: PodRow[] = [], stale: string[] = []) =>
    buildDecisions({ plan: p, pods, podTotal: pods.length, exceptions, staleIds: new Set(stale), nowMs: Date.parse(at("12:00")) });

  it("puts what is late first, then today's gaps, then paperwork", () => {
    const p = plan([
      job({ id: "a" }), job({ id: "b", jobDate: "2026-11-21" }), job({ id: "z", jobDate: "2026-12-05" }),
      job({ id: "c", status: "in_transit", driverId: "Sam", driverName: "Sam Test", collectedAt: at("08:00"), routeMinutes: 60, deliverBy: "10:00" }),
    ]);
    const out = build(p, [alert({ id: "low", severity: "low", title: "Bank details not captured" })], [pod]);
    expect(out.map((d) => d.id)).toEqual(["road:c", "assign:a", "pods", "assign:b", "alerts:compliance:Bank details not captured"]);
    expect(out[0]).toMatchObject({ title: "C is running late", when: "2h late", tone: "danger" });
    expect(out[2].when).toBe("2 days old");
  });

  it("groups alerts of one kind, with every item still reachable", () => {
    const list = ["u1", "u2", "u3"].map((u) => alert({ id: `compliance:global:bank-missing:${u}`, title: "Bank details not captured", actionRoute: `/admin/drivers/${u}` }));
    const [d] = build(plan([]), [...list, alert({ id: "e1", title: "Expires in 12d: insurance" }), alert({ id: "e2", title: "Expires in 3d: V5C", severity: "high" })]).slice(-1);
    const out = build(plan([]), [...list, alert({ id: "e1", title: "Expires in 12d: insurance" }), alert({ id: "e2", title: "Expires in 3d: V5C", severity: "high" })]);
    expect(out.map((x) => x.title)).toEqual(["2 documents expire soon", "3 drivers have no bank details"]);
    expect(out[0].tone).toBe("danger"); // the worst one sets the urgency
    expect(d.items).toHaveLength(3);
  });

  it("does not list the same problem twice", () => {
    const p = plan([job({ id: "a", status: "in_transit", driverId: "Sam", driverName: "Sam Test", collectedAt: at("08:00"), routeMinutes: 30 })]);
    const timing = [alert({ id: "timing:a:delivery-too-long", category: "timing", jobId: "a", title: "Delivery taking too long" }), alert({ id: "timing:p1:pod-delayed", category: "timing", jobId: "p1", title: "POD generation delayed" })];
    expect(build(p, timing, [pod], ["a"]).map((d) => d.kind).sort()).toEqual(["pods", "road"]);
    expect(build(plan([]), timing, []).map((d) => d.kind)).toEqual(["alerts", "alerts"]); // nothing else covers them: still shown
  });

  it("lists collections missed on an earlier day, and quiet jobs", () => {
    const p = plan([job({ id: "a", driverId: "Sam", driverName: "Sam Test", jobDate: "2026-11-19" }), job({ id: "b", status: "in_transit", driverId: "Jo", driverName: "Jo Test", routeMinutes: null })]);
    expect(build(p, [], [], ["a", "b"]).map((d) => [d.kind, d.title, d.when])).toEqual([
      ["overdue", "A has not been collected", "Due yesterday"], ["stale", "B has had no update for a day", ""],
    ]);
  });

  it("says a single record alert in plain words, and whose it is", () => {
    const [d] = build(plan([]), [alert({ id: "e1", title: "Expires in 11d: insurance_cert", detail: "Sam Okoro — insurance_cert" })]);
    expect([d.title, d.detail, d.items?.[0].label, d.items?.[0].detail]).toEqual(["Insurance certificate ends in 12 days", "Sam Okoro", "Sam Okoro", "Insurance certificate ends in 12 days"]);
  });

  it("reduces alert titles to their kind", () => {
    expect(["Licence expires in 5d", "Expired: insurance", "12 older completed jobs with no price"].map(alertKind)).toEqual(["Licence expires", "Expired", "older completed jobs with no price"]);
  });
});

describe("missed collections", () => {
  const list = (jobs: PlanJob[], now = "12:00") =>
    buildDecisions({ plan: plan(jobs, undefined, now), pods: [], podTotal: 0, exceptions: [], staleIds: new Set(), nowMs: Date.parse(at(now)) }).map((d) => [d.id, d.when, d.tone]);
  const planned = { driverId: "Sam", driverName: "Sam Test", collectFrom: "11:45" };

  it("raises a collection nobody has started half an hour after its time, not before", () => {
    expect(list([job({ id: "a", ...planned })])).toEqual([]);
    expect(list([job({ id: "a", ...planned })], "12:15")).toEqual([["overdue:a", "Due 11:45", "warning"]]);
    expect(list([job({ id: "a", ...planned, collectTo: "14:00" })], "13:00")).toEqual([]); // still inside its window
    expect(list([job({ id: "a", ...planned, collectFrom: null })], "18:00")).toEqual([]); // no time, no claim
    expect(list([job({ id: "a", ...planned, status: "pickup_in_progress" })], "13:00")).toEqual([]);
  });

  it("does not list it twice when a late driver already explains it", () => {
    const late = job({ id: "b", status: "in_transit", driverId: "Sam", driverName: "Sam Test", collectedAt: at("08:00"), routeMinutes: 60 });
    expect(list([late, job({ id: "a", ...planned })], "12:30").map((d) => d[0])).toEqual(["road:b"]);
  });

  it("puts a job with no driver first once its time has gone", () => {
    expect(list([job({ id: "a", collectFrom: "11:30" }), job({ id: "b", collectFrom: "15:00" })])).toEqual([["assign:a", "Due 11:30", "danger"], ["assign:b", "Today 15:00", "warning"]]);
    const note = (now: string) => plan([job({ id: "a", ...planned })], undefined, now).lanes.find((l) => l.id === "Sam")?.note;
    expect([note("11:00"), note("12:00")]).toEqual(["Collects at 11:45", "Was due at 11:45"]);
  });
});

describe("briefing", () => {
  it("states the day in plain sentences", () => {
    const p = plan([
      job({ id: "a" }), job({ id: "b", driverId: "Sam", driverName: "S" }), job({ id: "e", jobDate: "2026-11-21" }),
      job({ id: "c", status: "in_transit", driverId: "Jo", collectedAt: at("11:00") }), job({ id: "d", status: "pod_ready", driverId: "Jo", deliveredAt: at("09:00") }),
    ]);
    expect(briefing(p, 1, 3)).toEqual({
      headline: "Four moves today. One is on the road, one is still to collect, one needs a driver and one is delivered.",
      detail: "One move is booked ahead, for tomorrow. One POD is waiting for review and three completed jobs are overdue for invoicing.",
    });
  });
  it("handles an empty day, a finished day, and counts that did not load", () => {
    expect(briefing(plan([]), 0, 0)).toEqual({ headline: "No moves today.", detail: "" });
    expect(briefing(plan([job({ id: "d", status: "pod_ready", driverId: "Jo", deliveredAt: at("09:00") })]), null, null)).toEqual({ headline: "One move today. It is delivered.", detail: "" });
  });
});

describe("askPlan", () => {
  const p = plan([
    job({ id: "a", collectFrom: "15:00" }), job({ id: "b", collectFrom: "10:00" }), job({ id: "c" }),
    job({ id: "d", status: "in_transit", driverId: "Sam", driverName: "Sam Test", collectedAt: at("11:30"), deliveryCity: "Hull" }),
  ]);
  it("answers the questions it understands, and says what it could not check", () => {
    expect(askPlan("unassigned after 2pm", p)).toMatchObject({ title: "1 move with no driver after 14:00", note: "1 more has no collection time set.", jobs: [{ id: "a" }] });
    expect(askPlan("Who is free?", p)).toMatchObject({ title: "1 driver with nothing left to do today", drivers: [{ id: "Jo" }] });
    expect(askPlan("on the road", p)?.jobs.map((j) => j.id)).toEqual(["d"]);
    expect(askPlan("sam", p)).toMatchObject({ title: "Sam Test: 1 move" });
    expect(askPlan("jobs to hull", p)?.jobs.map((j) => j.id)).toEqual(["d"]);
    expect(askPlan("late", p)).toMatchObject({ title: "No moves late or well over route time", jobs: [] });
  });
  it("leaves everything else to the normal search", () => {
    expect([askPlan("ab", p), askPlan("BD18 SMR", p), askPlan("invoice prep", p), askPlan("to nowhere", p)]).toEqual([null, null, null, null]);
  });
});
