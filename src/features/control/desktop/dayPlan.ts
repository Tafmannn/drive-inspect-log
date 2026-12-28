import type { Report } from "../eta";
/**
 * Today's plan for the desktop Command Center: which moves belong to today,
 * what stage each is at, and where it sits on a driver's line. Pure.
 *
 * Honesty rules:
 *  - A job only gets a place on the clock when a real time is recorded: the
 *    collection inspection, or a collection time on the job. Otherwise it is
 *    listed as having no time set. A time is never invented.
 *  - An expected arrival is the recorded collection time plus the route time.
 *    Real moves often take longer than the route (breaks, charging, waiting),
 *    so running over the route time is not called late. "Late" needs an agreed
 *    delivery time on the job.
 */
import { JOB_STATUS } from "@/lib/statusConfig";
import { AWAITING_COLLECTION_STATUSES } from "@/lib/collectionDate";
import { clock, dayMinutes, duration, parseClock, plural } from "./planTime";

/** Over the route time by this much is worth a call to the driver. */
export const OVERRUN_MINUTES = 120;

export interface PlanJob {
  report?: Report;
  id: string;
  ref: string;
  reg: string;
  vehicle: string;
  status: string;
  driverId: string | null;
  driverName: string | null;
  pickupCity: string;
  pickupPostcode: string;
  deliveryCity: string;
  deliveryPostcode: string;
  /** YYYY-MM-DD */
  jobDate: string | null;
  collectFrom: string | null;
  collectTo: string | null;
  deliverBy: string | null;
  routeMinutes: number | null;
  routeMiles: number | null;
  collectedAt: string | null;
  deliveredAt: string | null;
  updatedAt: string;
}

export interface PlanDriver {
  id: string;
  name: string;
  phone: string | null;
  homePostcode: string | null;
  maxDailyMiles: number | null;
  /** Why this driver can't be given work, or null when they can. */
  blockedReason: string | null;
}

export type Stage = "unassigned" | "planned" | "collecting" | "road" | "delivered";

export interface PlacedJob extends PlanJob {
  stage: Stage;
  /** Place on the clock. Null when no time is recorded. */
  startMin: number | null;
  endMin: number | null;
  /** Agreed collection deadline in minutes, when the job has one. */
  collectByMin: number | null;
  deliverByMin: number | null;
  /** Collection plus route time, for a job that has been collected. */
  expectedMin: number | null;
  /** Minutes past the expected arrival so far (0 when not over, or not known). */
  overMin: number;
  /** 0 to 1 along the route, by time. Null when it can't be worked out. */
  progress: number | null;
}

export interface Lane {
  id: string;
  name: string;
  driver: PlanDriver | null;
  timed: (PlacedJob & { row: number })[];
  untimed: PlacedJob[];
  rows: number;
  note: string;
}

export interface Axis {
  startMin: number;
  endMin: number;
  ticks: number[];
}

export interface DayPlan {
  today: string;
  nowMin: number;
  jobs: PlacedJob[];
  upcoming: PlacedJob[];
  lanes: Lane[];
  axis: Axis;
  drivers: PlanDriver[];
  counts: { moves: number; road: number; toCollect: number; delivered: number; unassigned: number };
}

/** "at 14:00" for an agreed collection time, "by 16:00" when it is the end of a window. */
export const collectText = (job: PlacedJob) => (job.collectByMin == null ? "" : `${job.collectTo ? "by" : "at"} ${clock(job.collectByMin)}`);

/** Minutes since today's agreed collection time, for a move nobody has started. 0 when it is still ahead or there is none. */
export function minutesPastCollection(job: PlacedJob, plan: Pick<DayPlan, "today" | "nowMin">): number {
  const waiting = job.stage === "planned" || job.stage === "unassigned";
  return waiting && job.collectByMin != null && job.jobDate?.slice(0, 10) === plan.today ? Math.max(0, plan.nowMin - job.collectByMin) : 0;
}

export const UNASSIGNED_LANE = "unassigned";

const DELIVERED: string[] = [JOB_STATUS.DELIVERY_COMPLETE, JOB_STATUS.POD_READY, JOB_STATUS.COMPLETED];
const ON_ROAD: string[] = [JOB_STATUS.PICKUP_COMPLETE, JOB_STATUS.IN_TRANSIT, JOB_STATUS.DELIVERY_IN_PROGRESS];

export function stageOf(job: Pick<PlanJob, "status" | "driverId" | "driverName">): Stage | null {
  if (DELIVERED.includes(job.status)) return "delivered";
  if (ON_ROAD.includes(job.status)) return "road";
  if (job.status === JOB_STATUS.PICKUP_IN_PROGRESS) return "collecting";
  if (!AWAITING_COLLECTION_STATUSES.includes(job.status)) return null;
  return job.driverId || job.driverName?.trim() ? "planned" : "unassigned";
}

function onRoad(job: PlanJob, collected: number | null, nowMin: number) {
  const expectedMin = collected != null && job.routeMinutes != null ? collected + job.routeMinutes : null;
  if (collected == null || expectedMin == null) return { expectedMin, overMin: 0, progress: null };
  const atDelivery = job.status === JOB_STATUS.DELIVERY_IN_PROGRESS;
  const share = job.routeMinutes ? (nowMin - collected) / job.routeMinutes : 1;
  return {
    expectedMin,
    overMin: Math.max(0, nowMin - expectedMin),
    progress: atDelivery ? 1 : Math.min(1, Math.max(0, share)),
  };
}

export function placeJob(job: PlanJob, stage: Stage, today: string, nowMin: number): PlacedJob {
  // A collection time belongs to the job's own date: once that day has passed (or no
  // date was given) the time says nothing about today.
  const dated = (job.jobDate?.slice(0, 10) ?? "") >= today;
  const from = dated ? parseClock(job.collectFrom) : null;
  const to = dated ? parseClock(job.collectTo) : null;
  const collected = dayMinutes(job.collectedAt, today);
  const base = {
    ...job, stage,
    collectByMin: to ?? from,
    deliverByMin: parseClock(job.deliverBy),
    expectedMin: null as number | null, overMin: 0, progress: null as number | null,
  };
  if (stage === "delivered") {
    const endMin = dayMinutes(job.deliveredAt, today);
    const startMin = collected ?? (endMin != null && job.routeMinutes != null ? endMin - job.routeMinutes : null);
    return { ...base, startMin: startMin ?? endMin, endMin };
  }
  if (stage === "road") {
    const road = onRoad(job, collected, nowMin);
    return { ...base, ...road, startMin: collected, endMin: collected == null ? null : Math.max(road.expectedMin ?? nowMin, nowMin) };
  }
  if (stage === "collecting") {
    return { ...base, startMin: nowMin, endMin: nowMin + (job.routeMinutes ?? 60) };
  }
  const start = from ?? to;
  return { ...base, startMin: start, endMin: start == null ? null : start + (job.routeMinutes ?? 60) };
}

function belongsToday(job: PlanJob, stage: Stage, today: string): boolean {
  if (stage === "delivered") {
    const at = dayMinutes(job.deliveredAt, today);
    return at != null && at >= 0;
  }
  if (stage === "road" || stage === "collecting") return true;
  return !job.jobDate || job.jobDate.slice(0, 10) <= today;
}

/** Stack bars that overlap in time, so two jobs in one line are both readable. */
function packRows(jobs: PlacedJob[]): { timed: (PlacedJob & { row: number })[]; rows: number } {
  const ends: number[] = [];
  const timed = [...jobs]
    .sort((a, b) => (a.startMin ?? 0) - (b.startMin ?? 0))
    .map((job) => {
      let row = ends.findIndex((end) => end <= (job.startMin ?? 0));
      if (row < 0) row = ends.length;
      ends[row] = job.endMin ?? job.startMin ?? 0;
      return { ...job, row };
    });
  return { timed, rows: Math.max(1, ends.length) };
}

function laneNote(jobs: PlacedJob[], driver: PlanDriver | null, day: Pick<DayPlan, "today" | "nowMin">): string {
  const road = jobs.find((j) => j.stage === "road");
  if (road) {
    if (road.status === JOB_STATUS.DELIVERY_IN_PROGRESS) return `Delivering in ${road.deliveryCity}`;
    if (road.overMin > 0) return `${duration(road.overMin)} over route`;
    return road.expectedMin != null ? `Arrives ${clock(road.expectedMin)}` : "On the road";
  }
  if (jobs.some((j) => j.stage === "collecting")) return "Collecting now";
  const planned = jobs.filter((j) => j.stage === "planned");
  if (planned.length) {
    const next = planned.filter((j) => j.startMin != null).sort((a, b) => (a.startMin ?? 0) - (b.startMin ?? 0))[0];
    return next ? (minutesPastCollection(next, day) ? `Was due ${collectText(next)}` : `Collects at ${clock(next.startMin ?? 0)}`) : `${plural(planned.length, "collection")} to do`;
  }
  const last = lastDelivery(jobs);
  if (last) return last.endMin != null ? `Free since ${clock(last.endMin)}` : "Free";
  return driver?.blockedReason ?? "Free";
}

export function lastDelivery(jobs: PlacedJob[]): PlacedJob | null {
  return jobs.filter((j) => j.stage === "delivered").sort((a, b) => (b.endMin ?? -1) - (a.endMin ?? -1))[0] ?? null;
}

function laneRank(lane: Lane): number {
  if (lane.id === UNASSIGNED_LANE) return 0;
  const all = [...lane.timed, ...lane.untimed];
  if (all.some((j) => j.stage === "road" || j.stage === "collecting")) return 1;
  if (all.some((j) => j.stage === "planned")) return 2;
  if (all.length) return 3;
  return lane.driver?.blockedReason ? 5 : 4;
}

function buildLanes(jobs: PlacedJob[], drivers: PlanDriver[], day: Pick<DayPlan, "today" | "nowMin">): Lane[] {
  const lane = (id: string, name: string, driver: PlanDriver | null, own: PlacedJob[]): Lane => ({
    id, name, driver,
    ...packRows(own.filter((j) => j.startMin != null)),
    untimed: own.filter((j) => j.startMin == null),
    note: id === UNASSIGNED_LANE ? `${own.length} to assign` : laneNote(own, driver, day),
  });
  const known = new Set(drivers.map((d) => d.id));
  const lanes = drivers.map((d) => lane(d.id, d.name, d, jobs.filter((j) => j.driverId === d.id && j.stage !== "unassigned")));
  // Jobs held by someone who is not in the active driver list still need a line.
  const others = new Map<string, PlacedJob[]>();
  for (const job of jobs) {
    if (job.stage === "unassigned" || (job.driverId && known.has(job.driverId))) continue;
    const key = job.driverId ?? `name:${job.driverName}`;
    others.set(key, [...(others.get(key) ?? []), job]);
  }
  for (const [id, own] of others) lanes.push(lane(id, own[0].driverName || "Driver not found", null, own));
  const unassigned = jobs.filter((j) => j.stage === "unassigned");
  if (unassigned.length) lanes.push(lane(UNASSIGNED_LANE, "No driver", null, unassigned));
  return lanes.sort((a, b) => laneRank(a) - laneRank(b) || a.name.localeCompare(b.name));
}

/** 07:00 to 18:00, widened to whole hours when the day's work or the clock falls outside it. */
export function buildAxis(jobs: PlacedJob[], nowMin: number): Axis {
  // Something collected yesterday runs off the left edge rather than stretching the day back to midnight.
  const times = jobs.flatMap((j) => [j.startMin, j.endMin]).filter((m): m is number => m != null && m >= 0).map((m) => Math.min(1440, m));
  const startMin = Math.floor(Math.min(7 * 60, nowMin, ...times) / 60) * 60;
  const endMin = Math.ceil(Math.max(18 * 60, nowMin, ...times) / 60) * 60;
  const step = endMin - startMin > 13 * 60 ? 120 : 60;
  const ticks: number[] = [];
  for (let m = startMin; m <= endMin; m += step) ticks.push(m);
  return { startMin, endMin, ticks };
}

export function buildDayPlan(input: { jobs: PlanJob[]; drivers: PlanDriver[]; today: string; now: Date }): DayPlan {
  const { today, drivers } = input;
  const nowMin = dayMinutes(input.now.toISOString(), today) ?? 0;
  const jobs: PlacedJob[] = [];
  const upcoming: PlacedJob[] = [];
  for (const job of input.jobs) {
    const stage = stageOf(job);
    if (!stage) continue;
    if (belongsToday(job, stage, today)) jobs.push(placeJob(job, stage, today, nowMin));
    else if (stage === "planned" || stage === "unassigned") upcoming.push(placeJob(job, stage, today, nowMin));
  }
  upcoming.sort((a, b) => (a.jobDate ?? "").localeCompare(b.jobDate ?? "") || (a.startMin ?? 9999) - (b.startMin ?? 9999));
  const count = (...stages: Stage[]) => jobs.filter((j) => stages.includes(j.stage)).length;
  return {
    today, nowMin, jobs, upcoming, drivers,
    lanes: buildLanes(jobs, drivers, { today, nowMin }),
    axis: buildAxis(jobs, nowMin),
    counts: {
      moves: jobs.length,
      road: count("road", "collecting"),
      toCollect: count("planned", "unassigned"),
      delivered: count("delivered"),
      unassigned: count("unassigned"),
    },
  };
}

export interface PlanCheck {
  tone: "danger" | "warning" | "success" | "neutral";
  text: string;
}

/** How a move on the road compares with what was agreed, or with its route when nothing was agreed. */
export function againstPlan(job: PlacedJob): PlanCheck {
  if (job.stage === "collecting") return { tone: "neutral", text: "Collecting now" };
  if (job.collectedAt == null) return { tone: "neutral", text: "Collection time not recorded" };
  if (job.expectedMin == null) return { tone: "neutral", text: "Route time not known" };
  const arrival = job.expectedMin + job.overMin;
  if (job.deliverByMin != null) {
    const spare = job.deliverByMin - arrival;
    if (spare < 0) return { tone: "danger", text: `${duration(-spare)} late` };
    return { tone: "success", text: spare >= 1 ? `${duration(spare)} to spare` : "On time" };
  }
  if (job.overMin > 0) {
    return { tone: job.overMin >= OVERRUN_MINUTES ? "warning" : "neutral", text: `${duration(job.overMin)} over route time` };
  }
  return { tone: "neutral", text: "Within route time" };
}

/** The driver's next timed collection that a running move will not finish in time for. */
export function nextAtRisk(job: PlacedJob, plan: DayPlan): PlacedJob | null {
  if (job.stage !== "road" || job.expectedMin == null || !job.driverId) return null;
  const arrival = job.expectedMin + job.overMin;
  return plan.jobs
    .filter((j) => j.stage === "planned" && j.driverId === job.driverId && j.collectByMin != null && j.collectByMin < arrival)
    .sort((a, b) => (a.collectByMin ?? 0) - (b.collectByMin ?? 0))[0] ?? null;
}
