/**
 * Collection date (jobs.job_date): the day a vehicle is due to be collected.
 *
 * Single source of truth for "is this job due yet?", shared by the stale-job
 * rules and the driver ranking. Dates are plain YYYY-MM-DD strings compared
 * against the UK calendar day (never the UTC day, which is wrong for an hour
 * after midnight in summer). Pure functions only.
 */
import { JOB_STATUS } from "@/lib/statusConfig";

/** Active statuses where the driver has not started the collection. */
export const AWAITING_COLLECTION_STATUSES: string[] = [JOB_STATUS.ASSIGNED, JOB_STATUS.READY_FOR_PICKUP];

/** The UK calendar day as YYYY-MM-DD. */
export function ukToday(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * True while a job is simply waiting for its collection day: not started, and
 * the day is today or later. Jobs with no date are never "waiting".
 */
export function isWaitingForCollectionDay(
  job: { status: string; job_date?: string | null },
  today: string = ukToday(),
): boolean {
  return !!job.job_date && AWAITING_COLLECTION_STATUSES.includes(job.status) && job.job_date.slice(0, 10) >= today;
}

/** "Today", "Tomorrow", "Yesterday", or "Wed 25 Nov". Null when there is no valid date. */
export function dayLabel(day: string | null | undefined, today: string = ukToday()): string | null {
  if (!day) return null;
  const d = new Date(`${day.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  const diff = Math.round((d.getTime() - new Date(`${today}T12:00:00Z`).getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");
}

/** "Pickup at 14:00" for an agreed time, "Pickup from 09:00" when it opens a window. */
export function pickupTimeText(job: { pickup_time_from?: string | null; pickup_time_to?: string | null }): string | null {
  return job.pickup_time_from ? `Pickup ${job.pickup_time_to ? "from" : "at"} ${job.pickup_time_from}` : null;
}
