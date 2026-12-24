/**
 * Which driver suits an unassigned move, and why. Advisory only: nothing here
 * assigns anyone. Pure; distances are looked up by the caller.
 *
 * Unknown stays unknown: no home postcode, no route result or no collection
 * time is said plainly and never counted as "near" or "in time".
 */
import type { DayPlan, PlacedJob, PlanDriver } from "./dayPlan";
import { lastDelivery, minutesPastCollection } from "./dayPlan";
import { clock, duration, plural } from "./planTime";

export interface DriverOrigin {
  /** Where the driver will set off from, or null when we can't tell. */
  postcode: string | null;
  kind: "after" | "last-drop" | "home" | "unknown";
  city: string | null;
  afterReg: string | null;
  /** When they are free. Null means free all day, unless freeUnknown. */
  freeMin: number | null;
  freeUnknown: boolean;
}

export interface TravelLeg {
  miles: number | null;
  minutes: number | null;
}

export interface DriverFit {
  driver: PlanDriver;
  origin: DriverOrigin;
  miles: number | null;
  /** Minutes to spare before the collection deadline. Null when it can't be checked. */
  spareMin: number | null;
  /** "unchecked": the move has no time to check. "unsure": it has one, but the driver's own day is unclear. */
  verdict: "fits" | "unchecked" | "unsure" | "late" | "busy" | "blocked";
  /** A few words for the driver's line on the board. */
  short: string;
  overDailyLimit: boolean;
  otherUntimed: number;
}

const workDay = (job: PlacedJob, today: string) => {
  const day = job.jobDate?.slice(0, 10) ?? today;
  return day > today ? day : today;
};

function sameDayJobs(plan: DayPlan, target: PlacedJob, driverId: string): PlacedJob[] {
  const day = workDay(target, plan.today);
  const pool = day === plan.today ? plan.jobs : plan.upcoming;
  return pool.filter((j) => j.driverId === driverId && j.id !== target.id && workDay(j, plan.today) === day);
}

const HOME = (driver: PlanDriver): DriverOrigin => ({
  postcode: driver.homePostcode, kind: driver.homePostcode ? "home" : "unknown",
  city: null, afterReg: null, freeMin: null, freeUnknown: false,
});

/** Where a driver would set off from: the job before this one, else today's last drop, else home. */
export function driverOrigin(driver: PlanDriver, plan: DayPlan, target: PlacedJob): DriverOrigin {
  const own = sameDayJobs(plan, target, driver.id);
  const live = own.find((j) => j.stage === "road" || j.stage === "collecting");
  const after = (job: PlacedJob, freeMin: number | null): DriverOrigin => ({
    postcode: job.deliveryPostcode || null, kind: "after", city: job.deliveryCity, afterReg: job.reg,
    freeMin, freeUnknown: freeMin == null,
  });
  const before = own
    .filter((j) => j.stage === "planned" && j.startMin != null && target.startMin != null && j.startMin <= target.startMin)
    .sort((a, b) => (b.startMin ?? 0) - (a.startMin ?? 0))[0];
  if (before) {
    // That job's own timing can't be trusted if it should have started, or the one before it runs into it.
    const slipping = before.jobDate?.slice(0, 10) === plan.today
      && ((before.startMin ?? 0) < plan.nowMin || (!!live && (live.endMin ?? plan.nowMin) > (before.startMin ?? 0)));
    return after(before, before.routeMinutes == null || slipping ? null : before.endMin);
  }
  // Already past the route time: when they will be free is not known.
  if (live) return after(live, live.stage === "collecting" ? live.endMin : live.overMin > 0 ? null : live.expectedMin);
  const last = lastDelivery(own);
  if (last?.deliveryPostcode) {
    return { postcode: last.deliveryPostcode, kind: "last-drop", city: last.deliveryCity, afterReg: last.reg, freeMin: last.endMin, freeUnknown: false };
  }
  return HOME(driver);
}

function clashingJob(plan: DayPlan, target: PlacedJob, driverId: string): PlacedJob | null {
  if (target.startMin == null || target.endMin == null) return null;
  const { startMin, endMin } = target;
  return sameDayJobs(plan, target, driverId).find((j) =>
    j.stage === "planned" && j.startMin != null && j.endMin != null && j.startMin < endMin && j.endMin > startMin) ?? null;
}

const milesText = (miles: number) => `${Math.round(miles)} ${Math.round(miles) === 1 ? "mile" : "miles"} away`;

export function assessDriver(driver: PlanDriver, plan: DayPlan, target: PlacedJob, leg: TravelLeg | undefined): DriverFit {
  const origin = driverOrigin(driver, plan, target);
  const miles = leg?.miles ?? null;
  const fit: DriverFit = {
    driver, origin, miles, spareMin: null, verdict: "unchecked",
    short: miles == null ? "Distance not known" : milesText(miles),
    overDailyLimit: miles != null && driver.maxDailyMiles != null && miles > driver.maxDailyMiles,
    otherUntimed: sameDayJobs(plan, target, driver.id).filter((j) => j.stage === "planned" && j.startMin == null).length,
  };
  if (driver.blockedReason) return { ...fit, verdict: "blocked", short: driver.blockedReason };
  const clash = clashingJob(plan, target, driver.id);
  if (clash) return { ...fit, verdict: "busy", short: `On ${clash.reg} then` };
  // Once the agreed time has gone nobody can make it, so the question becomes who is nearest.
  if (target.collectByMin == null || minutesPastCollection(target, plan)) return fit;
  if (origin.freeUnknown) return { ...fit, verdict: "unsure", short: "Not clear when free" };
  if (leg?.minutes == null) return { ...fit, verdict: "unsure" };
  const today = workDay(target, plan.today) === plan.today;
  const leaves = Math.max(origin.freeMin ?? 0, today ? plan.nowMin : 0);
  const spareMin = target.collectByMin - (leaves + leg.minutes);
  if (spareMin < 0) return { ...fit, spareMin, verdict: "late", short: `${duration(-spareMin)} too late` };
  return { ...fit, spareMin, verdict: "fits" };
}

const VERDICT_ORDER: Record<DriverFit["verdict"], number> = { fits: 0, unchecked: 0, unsure: 1, late: 2, busy: 3, blocked: 4 };

/** Best first: can do it and near, then unknown distances, then too late, busy or not allowed. */
export function rankFits(fits: DriverFit[]): DriverFit[] {
  const score = (f: DriverFit) => VERDICT_ORDER[f.verdict] * 4 + (f.miles == null ? 2 : f.overDailyLimit ? 1 : 0);
  return [...fits].sort((a, b) => score(a) - score(b) || (a.miles ?? 0) - (b.miles ?? 0) || a.driver.name.localeCompare(b.driver.name));
}

/** The driver to suggest. Null unless someone is free, allowed, and has a known distance. */
export function bestFit(ranked: DriverFit[]): DriverFit | null {
  const top = ranked[0];
  return top && top.miles != null && (top.verdict === "fits" || top.verdict === "unchecked") ? top : null;
}

/** Less slack than this is worth a warning beside the suggestion. */
const TIGHT_MINUTES = 15;

const rounded = (miles: number) => plural(Math.round(miles), "mile");

/** The reason for a suggestion, in one or two plain sentences. */
export function fitReason(fit: DriverFit, target: PlacedJob): string {
  const { origin, driver } = fit;
  if (fit.miles == null) return "";
  const from = origin.kind === "after"
    ? `${driver.name} finishes ${origin.afterReg} in ${origin.city}${origin.freeMin != null ? ` about ${clock(origin.freeMin)}` : ""}, ${rounded(fit.miles)} from this collection.`
    : origin.kind === "last-drop"
      ? `${driver.name}'s last drop today was in ${origin.city}, ${rounded(fit.miles)} from this collection.`
      : `${driver.name} has nothing before this, and home is ${rounded(fit.miles)} from the collection.`;
  if (fit.spareMin != null) return `${from} That leaves ${fit.spareMin < TIGHT_MINUTES ? "only " : ""}${duration(fit.spareMin)} to spare${fit.spareMin < TIGHT_MINUTES ? ", so any delay would make it late" : ""}.`;
  return `${from} ${target.collectFrom || target.collectTo ? "The agreed collection time has passed" : "There is no collection time on this job"}, so check the timing.`;
}

const outward = (postcode: string) => postcode.trim().toUpperCase().replace(/\s*\d[A-Z]{2}$/, "").trim();

export interface RunPair {
  job: PlacedJob;
  first: PlacedJob;
  second: PlacedJob;
  district: string;
}

/**
 * Another unassigned move that starts in the postcode district where this one
 * ends (or the other way round), so one driver could do both without an empty leg.
 */
export function findRunPair(target: PlacedJob, plan: DayPlan): RunPair | null {
  const day = workDay(target, plan.today);
  const others = [...plan.jobs, ...plan.upcoming].filter((j) => j.stage === "unassigned" && j.id !== target.id && workDay(j, plan.today) === day);
  const follows = (a: PlacedJob, b: PlacedJob) => {
    const end = outward(a.deliveryPostcode);
    if (!end || end !== outward(b.pickupPostcode)) return false;
    // With both times known, the second collection must come after the first delivery.
    return a.endMin == null || b.collectByMin == null || a.endMin <= b.collectByMin;
  };
  for (const job of others) {
    if (follows(target, job)) return { job, first: target, second: job, district: outward(target.deliveryPostcode) };
    if (follows(job, target)) return { job, first: job, second: target, district: outward(job.deliveryPostcode) };
  }
  return null;
}

/** First names for buttons, or the full name when two drivers share one. */
export function buttonName(driver: PlanDriver, all: PlanDriver[]): string {
  const first = driver.name.trim().split(/\s+/)[0] ?? driver.name;
  return all.filter((d) => d.name.trim().split(/\s+/)[0] === first).length > 1 ? driver.name : first;
}
