import type { DayPlan, PlacedJob } from "./desktop/dayPlan";
import { clock, dayMinutes, parseClock } from "./desktop/planTime";

export interface Report {
  job_id: string;
  event_id: string;
  stage: "collection" | "delivery";
  reported_eta: string | null;
  next_job_id: string | null;
  transfer_minutes: number | null;
  created_at: string;
  can_undo: boolean;
}

// Accept exactly one London instant. Reject skipped or repeated clocks at DST changes.
export function londonInstant(day: string, value: string): string | null {
  const minute = parseClock(value);
  if (minute == null) return null;
  const utc = Date.parse(day + "T00:00:00Z");
  if (!Number.isFinite(utc)) return null;
  const choices = [0, 60].map(offset => new Date(utc + (minute - offset) * 60000).toISOString())
    .filter(iso => dayMinutes(iso, day) === minute);
  return choices.length === 1 ? choices[0] : null;
}

export function following(job: PlacedJob, plan: DayPlan) {
  if (!job.driverId || (job.stage === "planned" && job.startMin == null)) return undefined;
  return plan.jobs.filter(other => other.id !== job.id && other.driverId === job.driverId &&
    other.stage === "planned" && other.collectByMin != null &&
    (job.stage === "road" || (other.startMin ?? -1) >= (job.startMin ?? 0)))
    .sort((a, b) => a.collectByMin - b.collectByMin)[0];
}

export function project(job: PlacedJob, plan: DayPlan, iso: string, transfer: number | null) {
  const minutes = job.stage === "road" ? 0 : job.routeMinutes;
  const next = following(job, plan);
  if (minutes == null || minutes < 0) return { next, arrival: null, gap: null };
  const arrival = dayMinutes(new Date(Date.parse(iso) + minutes * 60000).toISOString(), plan.today);
  if (arrival == null || !next || transfer == null) return { next, arrival, gap: null };
  const ready = dayMinutes(new Date(Date.parse(iso) + (minutes + transfer) * 60000).toISOString(), plan.today);
  return { next, arrival, gap: ready == null ? null : next.collectByMin - ready };
}

export function impactText(result: ReturnType<typeof project>) {
  const { arrival, gap, next } = result;
  if (arrival == null) return "Route duration unknown. Delivery cannot be forecast.";
  const delivery = "Delivery " + clock(arrival);
  if (!next) return delivery + " · No later timed collection identified today";
  const label = delivery + " · " + next.ref + " due " + clock(next.collectByMin);
  if (gap == null) return label + " · Transfer unknown";
  if (gap < 0) return label + " · " + (-gap) + " min at risk";
  return label + " · " + gap + " min spare";
}

export function currentImpact(job: PlacedJob, plan: DayPlan) {
  const report = job.report;
  if (!report?.reported_eta) return null;
  const next = following(job, plan);
  return project(job, plan, report.reported_eta, next?.id === report.next_job_id ? report.transfer_minutes : null);
}
