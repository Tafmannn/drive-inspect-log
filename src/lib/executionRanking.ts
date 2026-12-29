import { displayJobNumber } from "@/lib/displayJobNumber";
/**
 * Execution Ranking — Two-stage lattice system.
 *
 * Stage A: Partition into execution classes
 *   1. current_active — in-progress workflow
 *   2. eligible_due_now — timing-constrained, executable today
 *   3. eligible_due_later — ready but no immediate deadline
 *   4. assigned_but_ineligible — blocked by prior step or restriction
 *   5. terminal — completed/cancelled/archived
 *
 * Stage B: Sort within class deterministically by:
 *   - due day (collection date; overdue and today count as the same day)
 *   - admin run order within that day
 *   - workflow continuation priority
 *   - actual date, then pickup time (most overdue first)
 *   - route adjacency (postcode prefix continuity)
 *   - created_at
 */

import { ukDate } from "@/lib/formatDisplay";
import type { Job } from "./types";
import { dayLabel, pickupTimeText, ukToday } from "./collectionDate";
import { JOB_STATUS, TERMINAL_STATUSES, isOperationallyClosed } from "./statusConfig";

// ── Executable State ─────────────────────────────────────────────────

export type ExecutableState = "executable" | "review_only" | "blocked";

export interface ExecutableEvaluation {
  state: ExecutableState;
  reason: string;
  /**
   * Set only when the block is the one-job-at-a-time lock: the reference of
   * the driver's other in-progress job. Admins may override this lock; every
   * other block (aborted, not actionable) stays absolute.
   */
  activeJobRef?: string;
}

/**
 * Evaluate whether a job is executable, review-only, or blocked.
 * Checks workflow status and active-job lock (driver has another in-progress job).
 *
 * @param job - The job to evaluate
 * @param siblingJobs - All jobs assigned to the same driver (for active-job lock)
 */
export function evaluateExecutableState(
  job: Job,
  siblingJobs?: Job[],
): ExecutableEvaluation {
  // Aborted: nothing to execute and no POD to review.
  if (job.status === JOB_STATUS.ABORTED) {
    return { state: "blocked", reason: "Aborted" };
  }

  // Terminal jobs are review-only
  if ((TERMINAL_STATUSES as string[]).includes(job.status)) {
    return { state: "review_only", reason: "Completed" };
  }

  // Pending statuses (delivery_complete, pod_ready) are review-only
  if (["delivery_complete", "pod_ready"].includes(job.status)) {
    return { state: "review_only", reason: "Awaiting review" };
  }

  // Draft/incomplete/cancelled are blocked
  if (["draft", "incomplete", "cancelled", "failed"].includes(job.status)) {
    return { state: "blocked", reason: "Not actionable" };
  }

  // Active-job lock: if driver has another in-progress job, block this one
  if (siblingJobs && siblingJobs.length > 0) {
    const inProgressStatuses = ["pickup_in_progress", "delivery_in_progress"];
    const thisIsInProgress = inProgressStatuses.includes(job.status);
    if (!thisIsInProgress) {
      const blockingJob = siblingJobs.find(
        (s) =>
          s.id !== job.id &&
          inProgressStatuses.includes(s.status) &&
          s.driver_id !== null &&
          s.driver_id === job.driver_id
      );
      if (blockingJob) {
        const blockRef = displayJobNumber(blockingJob.external_job_number);
        return {
          state: "blocked",
          reason: `Complete Job ${blockRef} first`,
          activeJobRef: blockRef,
        };
      }
    }
  }

  // Default: executable
  return { state: "executable", reason: "" };
}

// ── Execution Class ──────────────────────────────────────────────────

export type ExecutionClass =
  | "current_active"
  | "eligible_due_now"
  | "eligible_due_later"
  | "assigned_but_ineligible"
  | "terminal";

const CLASS_RANK: Record<ExecutionClass, number> = {
  current_active: 1,
  eligible_due_now: 2,
  eligible_due_later: 3,
  assigned_but_ineligible: 4,
  terminal: 5,
};

const IN_PROGRESS_STATUSES = [
  "pickup_in_progress",
  "delivery_in_progress",
];

/** Vehicle is with the driver: what matters now is when it may be delivered. */
const COLLECTED_STATUSES = ["pickup_complete", "in_transit"];

/** No known date: after every dated job. */
const UNDATED = "9999-12-31";
/** Nothing for the driver to do: after everything else. */
const NOT_ACTIONABLE = "9999-12-32";

type DueDayJob = { status: string; job_date: string | null; earliest_delivery_date: string | null };

/**
 * The day this job next needs the driver (YYYY-MM-DD, sortable).
 * Collected vehicles go by the earliest delivery date (or today when there is
 * none); everything else goes by the collection date.
 */
function dueDay(job: DueDayJob, today: string): string {
  if (IN_PROGRESS_STATUSES.includes(job.status)) return today;
  if (COLLECTED_STATUSES.includes(job.status)) return job.earliest_delivery_date ?? today;
  if (!["new", "assigned", "ready_for_pickup"].includes(job.status)) return NOT_ACTIONABLE;
  return job.job_date ?? job.earliest_delivery_date ?? UNDATED;
}

/** Day a job sorts under: its due day, with anything overdue counted as today. */
export function runOrderDay(job: DueDayJob, today: string = ukToday()): string {
  const due = dueDay(job, today);
  return due < today ? today : due;
}

function classifyJob(job: Job, execState: ExecutableEvaluation, today: string): ExecutionClass {
  // Terminal (aborted / cancelled included: no work left on them)
  if (isOperationallyClosed(job.status)) {
    return "terminal";
  }

  // Currently in-progress
  if (IN_PROGRESS_STATUSES.includes(job.status)) {
    return "current_active";
  }

  // Blocked or review-only → ineligible
  if (execState.state === "blocked" || execState.state === "review_only") {
    return "assigned_but_ineligible";
  }

  if (dueDay(job, today) <= today) return "eligible_due_now";

  return "eligible_due_later";
}

// ── Ranked Job ───────────────────────────────────────────────────────

export interface RankedJob extends Job {
  execution_rank: number;
  execution_class: ExecutionClass;
  execution_reason: string;
  executable_state: ExecutableState;
  is_next_recommended: boolean;
}

// ── Execution Reason ─────────────────────────────────────────────────

function executionReason(cls: ExecutionClass, job: Job, execEval: ExecutableEvaluation, today: string): string {
  switch (cls) {
    case "current_active":
      return "Current active job";
    case "eligible_due_now":
      // Once the vehicle is collected, the collection day and time are history.
      if (!COLLECTED_STATUSES.includes(job.status)) {
        if (job.job_date && job.job_date < today) return `Collection was due ${dayLabel(job.job_date, today)}`;
        const pickup = pickupTimeText(job);
        if (pickup) return pickup;
      }
      if (job.earliest_delivery_date) return `Deliver by ${ukDate(job.earliest_delivery_date)}`;
      return "Due today";
    case "eligible_due_later":
      return "Next recommended";
    case "assigned_but_ineligible":
      return execEval.reason || "Not yet eligible";
    case "terminal":
      return "Completed";
  }
}

// ── Stage B: Deterministic sort within class ─────────────────────────

function withinClassSort(a: RankedJob, b: RankedJob, lastDeliveryPostcode: string | null, today: string): number {
  // 0. Due day. A run order set for one day must not pull a later day's job
  // forward, so the day comes first. Anything overdue is worked today.
  const aDue = dueDay(a, today);
  const bDue = dueDay(b, today);
  const aDay = runOrderDay(a, today);
  const bDay = runOrderDay(b, today);
  if (aDay !== bDay) return aDay < bDay ? -1 : 1;

  // 1. Admin-set run order (jobs.route_order) — within a day, explicit dispatcher
  // intent beats every automatic heuristic. Jobs without one sort after ordered
  // jobs and fall through to the heuristics below.
  const aOrder = a.route_order ?? null;
  const bOrder = b.route_order ?? null;
  if (aOrder !== null || bOrder !== null) {
    if (aOrder !== null && bOrder !== null && aOrder !== bOrder) return aOrder - bOrder;
    if (aOrder !== null && bOrder === null) return -1;
    if (aOrder === null && bOrder !== null) return 1;
  }

  // 2. Workflow continuation: in_transit > pickup_complete > others
  const workflowPriority: Record<string, number> = {
    pickup_in_progress: 1,
    delivery_in_progress: 1,
    in_transit: 2,
    pickup_complete: 3,
    ready_for_pickup: 5,
    assigned: 5,
    new: 6,
  };
  const aPrio = workflowPriority[a.status] ?? 10;
  const bPrio = workflowPriority[b.status] ?? 10;
  if (aPrio !== bPrio) return aPrio - bPrio;

  // 3. Most overdue first. Times below only compare within the same date.
  if (aDue !== bDue) return aDue < bDue ? -1 : 1;

  // 4. Hard timing constraints (pickup_time_from)
  if (a.pickup_time_from && b.pickup_time_from) {
    const cmp = a.pickup_time_from.localeCompare(b.pickup_time_from);
    if (cmp !== 0) return cmp;
  }
  if (a.pickup_time_from && !b.pickup_time_from) return -1;
  if (!a.pickup_time_from && b.pickup_time_from) return 1;

  // 5. Route adjacency — postcode prefix match with last delivery
  if (lastDeliveryPostcode) {
    const aMatch = a.pickup_postcode?.slice(0, 3) === lastDeliveryPostcode;
    const bMatch = b.pickup_postcode?.slice(0, 3) === lastDeliveryPostcode;
    if (aMatch && !bMatch) return -1;
    if (!aMatch && bMatch) return 1;
  }

  // 6. created_at (stable tie-break)
  return a.created_at.localeCompare(b.created_at);
}

// ── Main rankJobs ────────────────────────────────────────────────────

export function rankJobs(jobs: Job[], today: string = ukToday()): RankedJob[] {
  // Stage A: classify
  const classified: RankedJob[] = jobs.map(job => {
    const execEval = evaluateExecutableState(job, jobs);
    const cls = classifyJob(job, execEval, today);
    return {
      ...job,
      execution_class: cls,
      execution_rank: CLASS_RANK[cls],
      execution_reason: executionReason(cls, job, execEval, today),
      executable_state: execEval.state,
      is_next_recommended: false,
    };
  });

  // Group by class
  const groups = new Map<ExecutionClass, RankedJob[]>();
  for (const j of classified) {
    const list = groups.get(j.execution_class) || [];
    list.push(j);
    groups.set(j.execution_class, list);
  }

  // Stage B: sort within each class
  const result: RankedJob[] = [];
  let lastDeliveryPostcode: string | null = null;

  const classOrder: ExecutionClass[] = [
    "current_active",
    "eligible_due_now",
    "eligible_due_later",
    "assigned_but_ineligible",
    "terminal",
  ];

  for (const cls of classOrder) {
    const group = groups.get(cls);
    if (!group || group.length === 0) continue;

    group.sort((a, b) => withinClassSort(a, b, lastDeliveryPostcode, today));
    result.push(...group);

    // Track last delivery postcode for route adjacency in next class
    const lastJob = group[group.length - 1];
    if (lastJob.delivery_postcode) {
      lastDeliveryPostcode = lastJob.delivery_postcode.slice(0, 3);
    }
  }

  // Mark exactly one recommended target (first executable non-terminal)
  const recommended = result.find(
    r => r.executable_state === "executable" && r.execution_class !== "terminal"
  );
  if (recommended) {
    recommended.is_next_recommended = true;
  }

  return result;
}
