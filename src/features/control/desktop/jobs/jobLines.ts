/**
 * What happens next on each job, and whether the office or the driver has to
 * do it. This is what the desktop Jobs page lists, groups and sorts by. Pure.
 *
 * It adds no rules of its own about jobs: stages and lateness come from the day
 * plan, stale and unassigned from the shared job selectors, missing signatures,
 * prices, invoices and MOT from the alerts engine. When one of those could not
 * be loaded the line says less; it never says a job is fine.
 */
import type { AttentionException } from "@/features/attention/types/exceptionTypes";
import { dispatchStatus, isActive, isJobStale, isPending, isUnassigned } from "@/features/jobs/selectors";
import { dayLabel, ukToday } from "@/lib/collectionDate";
import { JOB_STATUS } from "@/lib/statusConfig";
import type { JobControlRow } from "../../hooks/useControlJobsData";
import { againstPlan, collectText, minutesPastCollection, nextAtRisk, stageOf, type DayPlan, type PlacedJob } from "../dayPlan";
import { jobDecision, type Decision } from "../decisions";
import { clock, dayMinutes } from "../planTime";

export type StepTone = "danger" | "warning" | "info" | "muted";
export type StepKind =
  | "assign" | "late" | "overdue" | "alert" | "stale" // active, needs someone
  | "collecting" | "road" | "ahead" | "undated" // active, on track
  | "review" | "evidence" | "billing" | "finished" | "closed"; // delivered or ended
export type JobGroup = "needs" | "moving" | "ahead" | "finished" | "other";

export interface NextStep {
  kind: StepKind;
  title: string;
  sub: string;
  tone: StepTone;
  group: JobGroup;
  /** Lower is more urgent. Only compared within a group. */
  rank: number;
}

export interface JobLine {
  id: string;
  row: JobControlRow;
  /** The job in the day plan. Missing for older jobs, or when the plan did not load. */
  placed: PlacedJob | null;
  /** The Command Center's decision about this job, when it has one. */
  decision: Decision | null;
  alerts: AttentionException[];
  /** Listed as missing evidence, and nobody has marked it resolved. */
  evidenceOpen: boolean;
  driver: string | null;
  step: NextStep;
}

export interface LineContext {
  plan: DayPlan | null;
  alertsByJob: ReadonlyMap<string, AttentionException[]>;
  evidenceIds: ReadonlySet<string>;
  today: string;
  nowMs: number;
}

/** "Today" reads as "today" inside a sentence; "Tue 29 Dec" keeps its capitals. */
export const inSentence = (day: string) => (/^(Today|Tomorrow|Yesterday)$/.test(day) ? day.toLowerCase() : day);

/** "35 minutes", "3 hours" or "2 days". */
export function age(iso: string, nowMs: number): string {
  const min = Math.max(0, Math.floor((nowMs - Date.parse(iso)) / 60_000));
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (min < 60) return say(min, "minute");
  return min < 48 * 60 ? say(Math.floor(min / 60), "hour") : say(Math.floor(min / 1440), "day");
}

/** "Today 08:20" for a recorded moment, in UK time. */
export function momentText(iso: string, today: string): string {
  const day = ukToday(new Date(iso));
  return `${dayLabel(day, today) ?? ""} ${clock(dayMinutes(iso, day) ?? 0)}`.trim();
}

const step = (kind: StepKind, group: JobGroup, rank: number, tone: StepTone, title: string, sub = ""): NextStep => ({ kind, group, rank, tone, title, sub });

/** "Was due yesterday", "Collects today at 15:30", "No collection date". */
function collection(row: JobControlRow, placed: PlacedJob | null, plan: DayPlan | null, today: string): string {
  const day = dayLabel(row.job_date, today);
  if (!day) return "No collection date";
  if (placed && plan && minutesPastCollection(placed, plan)) return `Was due ${collectText(placed)}`;
  if ((row.job_date ?? "").slice(0, 10) < today) return `Was due ${inSentence(day)}`;
  return [`Collects ${inSentence(day)}`, placed ? collectText(placed) : ""].filter(Boolean).join(" ");
}

function decisionStep(decision: Decision, collects: string): NextStep {
  const kind = decision.kind === "assign" || decision.kind === "overdue" ? decision.kind : "late";
  const at = (tone: StepTone, title: string, sub: string) => step(kind, "needs", decision.rank, tone, title, sub);
  if (decision.kind === "assign") return at(decision.tone === "danger" ? "danger" : "warning", "Assign a driver", collects);
  if (decision.kind === "overdue") return at("danger", "Not collected yet", collects);
  const next = decision.nextJob;
  if (decision.tone === "danger" && next && decision.job && againstPlan(decision.job).tone !== "danger") {
    return at("danger", "Next collection at risk", `${next.reg} ${collectText(next)}`);
  }
  return at(decision.tone === "danger" ? "danger" : "warning", decision.tone === "danger" ? "Running late" : "Over its route time", decision.when);
}

const ALERT_RANK = { critical: 1, high: 8, medium: 25, low: 45 } as const;

/** Alerts that need someone while the job is still running. Billing waits until it is finished. */
export const liveAlerts = (alerts: AttentionException[]) => alerts.filter((a) => a.category !== "billing" && a.severity !== "low");

function activeStep(row: JobControlRow, placed: PlacedJob | null, decision: Decision | null, alerts: AttentionException[], ctx: LineContext): NextStep {
  const collects = collection(row, placed, ctx.plan, ctx.today);
  const alert = liveAlerts(alerts)[0]; // the engine lists the most serious first
  const alerting = alert ? step("alert", "needs", ALERT_RANK[alert.severity], alert.severity === "medium" ? "warning" : "danger", "Check this job", alert.title) : null;
  const decided = decision ? decisionStep(decision, collects) : isUnassigned(row) ? step("assign", "needs", 10, "warning", "Assign a driver", collects) : null;
  if (alerting && (!decided || alerting.rank < decided.rank)) return alerting;
  if (decided) return decided;
  if (isJobStale(row)) return step("stale", "needs", 30, "warning", "Ask for an update", `Nothing for ${age(row.updated_at, ctx.nowMs)}`);

  const stage = placed?.stage ?? stageOf({ status: row.status, driverId: row.driver_id, driverName: row.resolvedDriverName });
  if (stage === "collecting") return step("collecting", "moving", 0, "info", "Collecting now", row.pickup_city);
  if (stage === "road") {
    const check = placed ? againstPlan(placed).text : "";
    if (row.status === JOB_STATUS.DELIVERY_IN_PROGRESS) return step("road", "moving", 0, "info", "Delivering now", row.delivery_city);
    if (placed?.expectedMin != null && !placed.overMin) return step("road", "moving", placed.expectedMin, "info", `Arriving ${clock(placed.expectedMin)}`, check);
    return step("road", "moving", placed?.expectedMin ?? 1e6, "info", "On the road", check);
  }
  if (!row.job_date) return step("undated", "ahead", 1e6, "warning", "Add a collection date", "Not planned for any day");
  if (placed && ctx.plan) {
    const { plan } = ctx;
    // The late move is the one to act on, so this stays here and says why it is at risk.
    if (plan.jobs.some((j) => j.driverId === placed.driverId && nextAtRisk(j, plan)?.id === placed.id)) {
      return step("ahead", "ahead", placed.startMin ?? 0, "danger", collects, "Driver still on another job");
    }
    if (minutesPastCollection(placed, plan)) return step("ahead", "ahead", placed.startMin ?? 0, "warning", collects, "Not started yet");
  }
  const time = placed ? collectText(placed) : "";
  return step("ahead", "ahead", placed?.startMin ?? 1e4, "muted", collects, time || !placed ? "Driver assigned" : "Driver assigned, no time set");
}

const missingInspection = (row: JobControlRow) => {
  if (!row.has_delivery_inspection && !row.has_pickup_inspection) return "No inspections";
  return !row.has_delivery_inspection ? "No delivery inspection" : !row.has_pickup_inspection ? "No collection inspection" : null;
};

const UNSIGNED: Record<string, string> = {
  "Missing customer signature": "The customer hasn't signed",
  "Missing driver signature": "The driver hasn't signed",
};
/** What the office does next about a finished job, in the order it has to be done. */
const BILLING: { alert: string; title: string; sub: string; says: string }[] = [
  { alert: "Completed job has no price", title: "Set a price", sub: "It can't be invoiced yet", says: "has no price" },
  { alert: "Completed job not linked to a client", title: "Link it to a client", sub: "It can't be invoiced yet", says: "isn't linked to a client" },
  { alert: "Completed job not invoiced", title: "Invoice it", sub: "Not on any invoice", says: "isn't on any invoice" },
  { alert: "Waiting for the client's own invoice", title: "Record their invoice", sub: "This client invoices themselves", says: "is waiting for the client's invoice" },
];
export const billingStep = (alerts: AttentionException[]) => BILLING.find((b) => alerts.some((a) => a.title === b.alert));

function closedStep(row: JobControlRow, alerts: AttentionException[], evidenceOpen: boolean, ctx: LineContext): NextStep {
  const missing = missingInspection(row);
  const unsigned = alerts.map((a) => UNSIGNED[a.title]).filter(Boolean);
  const finished = row.completed_at ? dayLabel(ukToday(new Date(row.completed_at)), ctx.today) : null;
  if (isPending(row.status)) {
    const waiting = `Waiting ${age(row.updated_at, ctx.nowMs)}`;
    if (missing) return step("review", "needs", 20, "danger", missing, waiting);
    if (unsigned.length) return step("review", "needs", 22, "danger", "Get a signature", unsigned.length > 1 ? "Nobody has signed" : unsigned[0]);
    return step("review", "needs", 40, "warning", "Review the POD", waiting);
  }
  if (row.status !== JOB_STATUS.COMPLETED) {
    const label = dispatchStatus(row).label.toLowerCase().replace(/_/g, " ");
    return step("closed", "other", 0, "muted", label.charAt(0).toUpperCase() + label.slice(1), `Updated ${age(row.updated_at, ctx.nowMs)} ago`);
  }
  const when = finished ? `Finished ${inSentence(finished)}` : "Finished";
  if (evidenceOpen && missing) return step("evidence", "needs", 24, "danger", missing, when);
  const billing = billingStep(alerts);
  if (billing) return step("billing", "finished", 0, "warning", billing.title, billing.sub);
  if (unsigned.length) return step("finished", "finished", 1, "warning", "No signature", unsigned.length > 1 ? "Nobody has signed" : unsigned[0]);
  return step("finished", "finished", 2, "muted", "Finished", finished ?? "");
}

export function describeJob(row: JobControlRow, placed: PlacedJob | null, ctx: LineContext): JobLine {
  const alerts = ctx.alertsByJob.get(row.id) ?? [];
  const evidenceOpen = ctx.evidenceIds.has(row.id);
  const active = isActive(row.status);
  const decision = active && placed && ctx.plan ? jobDecision(placed, ctx.plan) : null;
  return {
    id: row.id, row, placed, decision, alerts, evidenceOpen,
    driver: isUnassigned(row) ? null : row.resolvedDriverName?.trim() || row.driver_name?.trim() || "Driver not found",
    step: active ? activeStep(row, placed, decision, alerts, ctx) : closedStep(row, alerts, evidenceOpen, ctx),
  };
}

const startOf = (line: JobLine) => `${line.row.job_date?.slice(0, 10) ?? "9999"} ${String(line.placed?.startMin ?? 9999).padStart(5, "0")}`;

/** Most urgent first. Same urgency: the earliest collection, then whichever has waited longest. */
export function byUrgency(a: JobLine, b: JobLine): number {
  if (a.step.group === "finished" && a.step.rank === b.step.rank) return (b.row.completed_at ?? "").localeCompare(a.row.completed_at ?? "");
  if (a.step.group === "ahead") return startOf(a).localeCompare(startOf(b));
  return a.step.rank - b.step.rank || startOf(a).localeCompare(startOf(b)) || a.row.updated_at.localeCompare(b.row.updated_at);
}

export interface LineGroup {
  key: JobGroup;
  title: string;
  note: string;
  lines: JobLine[];
}

const GROUPS: [JobGroup, string, string][] = [
  ["needs", "Needs you", "Decisions and missing details"],
  ["moving", "Moving now", "Drivers on the road"],
  ["ahead", "Coming up", "In collection order"],
  ["finished", "Recently finished", ""],
  ["other", "Other", ""],
];

export function groupLines(lines: JobLine[]): LineGroup[] {
  return GROUPS.map(([key, title, note]) => {
    const own = lines.filter((l) => l.step.group === key).sort(byUrgency);
    const unbilled = key === "finished" ? own.filter((l) => l.step.rank === 0).length : 0;
    return { key, title, lines: own, note: unbilled ? `${unbilled} still to price or invoice` : note };
  }).filter((g) => g.lines.length > 0);
}

/** Jobs a driver can be given from the list: in the plan, not started, and nobody has them. */
export const canGive = (line: JobLine): line is JobLine & { placed: PlacedJob } => line.placed?.stage === "unassigned";

/** Two collections one driver could not both make, going by the times set on them. */
export function overlapping(jobs: PlacedJob[]): [PlacedJob, PlacedJob] | null {
  for (const a of jobs) {
    for (const b of jobs) {
      if (a === b || a.jobDate !== b.jobDate || a.startMin == null || b.startMin == null || a.endMin == null) continue;
      if (a.startMin <= b.startMin && b.startMin < a.endMin) return [a, b];
    }
  }
  return null;
}

/** "Today", "Tue 29 Dec" and the time, for the Collection column. */
export function collectionCell(line: JobLine, today: string): { day: string; time: string } {
  const { placed, row } = line;
  const day = dayLabel(row.job_date, today) ?? "No date";
  if (!placed) return { day, time: "" };
  // Once collected, the real day and time matter more than the ones that were planned.
  if (placed.collectedAt && (placed.stage === "road" || placed.stage === "delivered")) {
    const at = new Date(placed.collectedAt);
    return { day: dayLabel(ukToday(at), today) ?? day, time: clock(dayMinutes(placed.collectedAt, ukToday(at)) ?? 0) };
  }
  if (placed.stage !== "planned" && placed.stage !== "unassigned") return { day, time: "" };
  const time = placed.collectTo ?? placed.collectFrom;
  return { day, time: time ? time.slice(0, 5) : placed.jobDate ? "No time set" : "" };
}

