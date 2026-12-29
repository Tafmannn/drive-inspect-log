import { displayJobNumber } from "@/lib/displayJobNumber";
/**
 * One job, read once for the desktop Job page: where it has got to, the
 * inspections that count, and what is missing before it can close. Pure.
 *
 * Stages come from the day plan and missing evidence from evidenceHealth, the
 * same rule the POD page uses to allow or refuse closing.
 */
import { ukToday } from "@/lib/collectionDate";
import { evaluateEvidenceHealth, type EvidenceHealthResult } from "@/lib/evidenceHealth";
import { jobWorkspaceEvidenceRequirements } from "@/lib/jobWorkspaceEvidence";
import { JOB_STATUS } from "@/lib/statusConfig";
import type { Inspection, JobWithRelations } from "@/lib/types";
import { placeJob, stageOf, type PlacedJob } from "../dayPlan";
import { dayMinutes } from "../planTime";

export type DeskJob = JobWithRelations & { org_id?: string | null; client_id?: string | null; current_run_id?: string | null };

/** "draft" is not ready to run; "stopped" is cancelled, aborted, failed or archived. */
export type DeskStage = "draft" | "unassigned" | "planned" | "collecting" | "road" | "review" | "closed" | "stopped";

/** A part of the job that exists, or may exist, but did not load. Never the same as missing. */
export type NotLoaded = "pickup" | "delivery" | "photos" | "damage" | "history";

export interface JobFacts {
  job: DeskJob;
  stage: DeskStage;
  /** The job on today's clock. Null when it is not running or finished. */
  placed: PlacedJob | null;
  driver: string | null;
  pickup: Inspection | null;
  delivery: Inspection | null;
  /** Recorded moments only. Null means nobody recorded one. */
  collectedAt: string | null;
  deliveredAt: string | null;
  health: EvidenceHealthResult;
  notLoaded: NotLoaded[];
  today: string;
  now: Date;
}

const STOPPED: string[] = [JOB_STATUS.CANCELLED, JOB_STATUS.ABORTED, JOB_STATUS.FAILED, JOB_STATUS.ARCHIVED];
const when = (i: Inspection) => i.inspected_at ?? i.created_at;
const latest = (job: DeskJob, type: "pickup" | "delivery") =>
  job.inspections.filter((i) => i.type === type).sort((a, b) => (when(b) ?? "").localeCompare(when(a) ?? ""))[0] ?? null;

export function readJob(job: DeskJob, now: Date): JobFacts {
  const today = ukToday(now);
  const driver = job.resolvedDriverName?.trim() || job.driver_name?.trim() || null;
  const pickup = latest(job, "pickup");
  const delivery = latest(job, "delivery");
  const collectedAt = pickup ? when(pickup) : null;
  const deliveredAt = delivery ? when(delivery) : null;
  const base = stageOf({ status: job.status, driverId: job.driver_id, driverName: driver });
  const placed = base && placeJob({
    id: job.id, ref: displayJobNumber(job.external_job_number), reg: job.vehicle_reg,
    vehicle: [job.vehicle_make, job.vehicle_model].filter(Boolean).join(" "),
    status: job.status, driverId: job.driver_id, driverName: driver,
    pickupCity: job.pickup_city, pickupPostcode: job.pickup_postcode, deliveryCity: job.delivery_city, deliveryPostcode: job.delivery_postcode,
    jobDate: job.job_date, collectFrom: job.pickup_time_from, collectTo: job.pickup_time_to,
    deliverBy: job.promise_by_time ?? job.delivery_time_to ?? job.delivery_time_from,
    routeMinutes: job.route_eta_minutes ?? null, routeMiles: job.route_distance_miles ?? null,
    collectedAt, deliveredAt: deliveredAt ?? job.completed_at, updatedAt: job.updated_at,
  }, base, today, dayMinutes(now.toISOString(), today) ?? 0);
  return {
    job, placed, driver, pickup, delivery, collectedAt, deliveredAt, today, now,
    stage: base === "delivered" ? (job.status === JOB_STATUS.COMPLETED ? "closed" : "review")
      : base ?? (STOPPED.includes(job.status) ? "stopped" : "draft"),
    health: evaluateEvidenceHealth({
      ...jobWorkspaceEvidenceRequirements(job.status, job.has_pickup_inspection, job.has_delivery_inspection),
      currentRunId: job.current_run_id ?? null, photos: job.photos, inspections: job.inspections,
    }),
    // An inspection the job says was submitted, but that is not here, did not load.
    notLoaded: [
      ...(job.has_pickup_inspection && !pickup ? ["pickup" as const] : []),
      ...(job.has_delivery_inspection && !delivery ? ["delivery" as const] : []),
      ...(job.notLoaded ?? []).filter((part) => part !== "inspections"),
    ],
  };
}

/** Delivered, whether or not it has been closed: the closing checks apply. */
export const isDelivered = (stage: DeskStage) => stage === "review" || stage === "closed";
